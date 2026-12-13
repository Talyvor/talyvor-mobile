//! B68.27: the phone's MLS core, end to end between devices, with Lens played by the test.

use openmls::prelude::tls_codec::Deserialize as _;
use openmls::prelude::{MlsMessageBodyIn, MlsMessageIn, WireFormat};
use talyvor_mls::{verify_code, Device, Error, Received, CALL_KEY_LABEL};

fn device(name: &str) -> Device {
    Device::create(name.as_bytes()).unwrap()
}

/// Each device learns the others' registered keys, as the app does from Lens.
fn introduce(devices: &mut [&mut Device]) {
    let keys: Vec<_> = devices
        .iter()
        .map(|d| (d.identity(), d.signature_public_key()))
        .collect();
    for device in devices.iter_mut() {
        for (identity, key) in &keys {
            device.trust_device(identity, key);
        }
    }
}

/// `owner` makes a group and adds `others`; each joins from the Welcome. Returns the group id.
fn group(owner: &mut Device, others: &mut [&mut Device]) -> Vec<u8> {
    let group_id = owner.create_group().unwrap();
    let key_packages: Vec<_> = others
        .iter()
        .map(|d| d.key_packages(1).unwrap().remove(0))
        .collect();
    let out = owner.add_members(&group_id, &key_packages).unwrap();
    owner.merge_pending_commit(&group_id).unwrap();
    for other in others.iter_mut() {
        assert_eq!(other.join(out.welcome.as_ref().unwrap()).unwrap(), group_id);
    }
    group_id
}

fn application(from: &[u8], text: &[u8]) -> Received {
    Received::Application {
        sender: from.to_vec(),
        plaintext: text.to_vec(),
    }
}

fn wire_format(message: &[u8]) -> WireFormat {
    match MlsMessageIn::tls_deserialize_exact(message)
        .unwrap()
        .extract()
    {
        MlsMessageBodyIn::PublicMessage(_) => WireFormat::PublicMessage,
        MlsMessageBodyIn::PrivateMessage(_) => WireFormat::PrivateMessage,
        _ => panic!("not a protocol message"),
    }
}

#[test]
fn two_members_exchange_messages() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    introduce(&mut [&mut alice, &mut bob]);
    let group_id = alice.create_group().unwrap();
    let out = alice
        .add_members(&group_id, &bob.key_packages(1).unwrap())
        .unwrap();
    // Lens reads the Commit's public part; chat messages are always private.
    assert_eq!(wire_format(&out.commit), WireFormat::PublicMessage);
    assert_eq!(alice.merge_pending_commit(&group_id).unwrap(), 1);
    assert_eq!(bob.join(&out.welcome.unwrap()).unwrap(), group_id);

    assert_eq!(bob.epoch(&group_id).unwrap(), 1);
    assert_eq!(
        bob.members(&group_id).unwrap(),
        vec![b"alice-phone".to_vec(), b"bob-phone".to_vec()]
    );

    let hello = alice.encrypt(&group_id, b"hello bob").unwrap();
    assert_eq!(wire_format(&hello), WireFormat::PrivateMessage);
    assert!(!hello.windows(9).any(|w| w == b"hello bob"));
    assert_eq!(
        bob.receive(&hello).unwrap(),
        application(b"alice-phone", b"hello bob")
    );
    let reply = bob.encrypt(&group_id, b"hi alice").unwrap();
    assert_eq!(
        alice.receive(&reply).unwrap(),
        application(b"bob-phone", b"hi alice")
    );

    // Both derive the same call key; another call gets another key.
    let key = alice
        .export_secret(&group_id, CALL_KEY_LABEL, b"call-1", 32)
        .unwrap();
    assert_eq!(key.len(), 32);
    assert_eq!(
        bob.export_secret(&group_id, CALL_KEY_LABEL, b"call-1", 32)
            .unwrap(),
        key
    );
    assert_ne!(
        bob.export_secret(&group_id, CALL_KEY_LABEL, b"call-2", 32)
            .unwrap(),
        key
    );
}

#[test]
fn a_removed_member_cannot_decrypt_the_next_epoch() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    let mut carol = device("carol-phone");
    introduce(&mut [&mut alice, &mut bob, &mut carol]);
    let group_id = group(&mut alice, &mut [&mut bob, &mut carol]);
    // A copy of Bob that never hears of his removal, as if Lens's Commit never reached him.
    let mut stale_bob = Device::load(&bob.save()).unwrap();
    let old_key = bob
        .export_secret(&group_id, CALL_KEY_LABEL, b"call", 32)
        .unwrap();

    let out = alice
        .remove_members(&group_id, &[b"bob-phone".to_vec()])
        .unwrap();
    assert_eq!(wire_format(&out.commit), WireFormat::PublicMessage);
    alice.merge_pending_commit(&group_id).unwrap();
    assert_eq!(
        carol.receive(&out.commit).unwrap(),
        Received::Commit {
            sender: Some(b"alice-phone".to_vec()),
            added: vec![],
            removed: vec![b"bob-phone".to_vec()],
            removed_me: false,
            epoch: 2,
        }
    );
    match bob.receive(&out.commit).unwrap() {
        Received::Commit { removed_me, .. } => assert!(removed_me),
        other => panic!("expected a Commit, got {other:?}"),
    }
    assert!(!bob.is_member(&group_id).unwrap());

    let secret = alice.encrypt(&group_id, b"after bob left").unwrap();
    assert_eq!(
        carol.receive(&secret).unwrap(),
        application(b"alice-phone", b"after bob left")
    );
    assert_eq!(bob.receive(&secret), Err(Error::NotAMember));
    assert!(matches!(stale_bob.receive(&secret), Err(Error::Refused(_))));

    // The next epoch's call key is new, and Bob can derive neither it nor anything else.
    let new_key = alice
        .export_secret(&group_id, CALL_KEY_LABEL, b"call", 32)
        .unwrap();
    assert_ne!(new_key, old_key);
    assert_eq!(
        bob.export_secret(&group_id, CALL_KEY_LABEL, b"call", 32),
        Err(Error::NotAMember)
    );
    assert_eq!(
        stale_bob
            .export_secret(&group_id, CALL_KEY_LABEL, b"call", 32)
            .unwrap(),
        old_key
    );
}

#[test]
fn a_replayed_or_tampered_message_is_refused() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    let mut carol = device("carol-phone");
    introduce(&mut [&mut alice, &mut bob, &mut carol]);
    let group_id = group(&mut alice, &mut [&mut bob]);

    // A chat message with one bit flipped in its ciphertext.
    let message = alice.encrypt(&group_id, b"pay 10").unwrap();
    let mut tampered = message.clone();
    *tampered.last_mut().unwrap() ^= 1;
    assert!(matches!(bob.receive(&tampered), Err(Error::Refused(_))));
    assert_eq!(
        bob.receive(&message).unwrap(),
        application(b"alice-phone", b"pay 10")
    );
    // The same message again.
    assert!(matches!(bob.receive(&message), Err(Error::Refused(_))));

    // A Commit with one bit flipped in its signature is refused and leaves the epoch alone.
    let out = alice
        .add_members(&group_id, &carol.key_packages(1).unwrap())
        .unwrap();
    alice.merge_pending_commit(&group_id).unwrap();
    let mut tampered = out.commit.clone();
    *tampered.last_mut().unwrap() ^= 1;
    assert!(matches!(bob.receive(&tampered), Err(Error::Refused(_))));
    assert_eq!(bob.epoch(&group_id).unwrap(), 1);
    assert!(matches!(
        bob.receive(&out.commit).unwrap(),
        Received::Commit { epoch: 2, .. }
    ));
    // The same Commit again, now from a past epoch.
    assert!(matches!(bob.receive(&out.commit), Err(Error::Refused(_))));
    assert_eq!(bob.epoch(&group_id).unwrap(), 2);

    // A Welcome used twice, and a key package that is not one.
    let welcome = out.welcome.unwrap();
    carol.join(&welcome).unwrap();
    assert!(matches!(carol.join(&welcome), Err(Error::Refused(_))));
    assert_eq!(
        alice.add_members(&group_id, &[b"not a key package".to_vec()]),
        Err(Error::Malformed)
    );
}

#[test]
fn state_survives_save_and_load() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    introduce(&mut [&mut alice, &mut bob]);
    let bob_public_key = bob.signature_public_key();
    // Bob's key package goes to Lens before the app is closed; its private half is in the state.
    let key_packages = bob.key_packages(1).unwrap();
    let mut bob = Device::load(&bob.save()).unwrap();
    assert_eq!(bob.identity(), b"bob-phone");
    assert_eq!(bob.signature_public_key(), bob_public_key);

    let group_id = alice.create_group().unwrap();
    let out = alice.add_members(&group_id, &key_packages).unwrap();
    // Alice is closed with her Commit pending, and merges it once Lens has taken it.
    let mut alice = Device::load(&alice.save()).unwrap();
    alice.merge_pending_commit(&group_id).unwrap();
    bob.join(&out.welcome.unwrap()).unwrap();

    let first = alice.encrypt(&group_id, b"one").unwrap();
    let second = alice.encrypt(&group_id, b"two").unwrap();
    bob.receive(&first).unwrap();
    let mut alice = Device::load(&alice.save()).unwrap();
    let mut bob = Device::load(&bob.save()).unwrap();
    assert_eq!(
        bob.receive(&second).unwrap(),
        application(b"alice-phone", b"two")
    );
    // What was already read stays read after a reload.
    assert!(matches!(bob.receive(&first), Err(Error::Refused(_))));
    let reply = bob.encrypt(&group_id, b"three").unwrap();
    assert_eq!(
        alice.receive(&reply).unwrap(),
        application(b"bob-phone", b"three")
    );

    assert_eq!(Device::load(b"not a state").err(), Some(Error::BadState));
    let mut truncated = bob.save();
    truncated.pop();
    assert_eq!(Device::load(&truncated).err(), Some(Error::BadState));
}

#[test]
fn a_commit_lens_refused_is_discarded_and_the_winner_merged() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    let mut carol = device("carol-phone");
    let mut dave = device("dave-phone");
    introduce(&mut [&mut alice, &mut bob, &mut carol, &mut dave]);
    let group_id = group(&mut alice, &mut [&mut bob]);

    // Both commit for epoch 1; Lens takes Alice's and answers Bob's with 409.
    let alices = alice
        .add_members(&group_id, &carol.key_packages(1).unwrap())
        .unwrap();
    let bobs = bob
        .add_members(&group_id, &dave.key_packages(1).unwrap())
        .unwrap();
    assert_eq!(
        alice.receive(&alices.commit).unwrap(),
        Received::OwnCommit { epoch: 2 }
    );
    bob.discard_pending_commit(&group_id).unwrap();
    assert!(matches!(
        bob.receive(&alices.commit).unwrap(),
        Received::Commit { epoch: 2, .. }
    ));
    assert!(matches!(
        alice.receive(&bobs.commit),
        Err(Error::Refused(_))
    ));

    let message = bob.encrypt(&group_id, b"still here").unwrap();
    assert_eq!(
        alice.receive(&message).unwrap(),
        application(b"bob-phone", b"still here")
    );
}

#[test]
fn only_devices_lens_registered_get_in() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    let mut carol = device("carol-phone");
    let mut eve = device("eve-phone");
    introduce(&mut [&mut alice, &mut bob, &mut carol]);
    let group_id = group(&mut alice, &mut [&mut bob]);

    // A device Lens never vouched for, and one that claims Carol's id with its own key.
    let refused = Some(Error::Refused("unknown device"));
    assert_eq!(
        alice
            .add_members(&group_id, &eve.key_packages(1).unwrap())
            .err(),
        refused
    );
    let fake_carol = device("carol-phone");
    assert_eq!(
        alice
            .add_members(&group_id, &fake_carol.key_packages(1).unwrap())
            .err(),
        refused
    );
    // Someone already in the group, a second time.
    assert_eq!(
        alice
            .add_members(&group_id, &bob.key_packages(1).unwrap())
            .err(),
        Some(Error::Refused("already a member"))
    );

    // Bob trusts Eve, Alice doesn't: Alice refuses Bob's Commit adding her and stays where she was.
    bob.trust_device(&eve.identity(), &eve.signature_public_key());
    let out = bob
        .add_members(&group_id, &eve.key_packages(1).unwrap())
        .unwrap();
    assert_eq!(alice.receive(&out.commit).err(), refused);
    assert_eq!(alice.epoch(&group_id).unwrap(), 1);

    // Carol trusts Alice and Bob; a group with Eve in it is refused at the Welcome.
    bob.merge_pending_commit(&group_id).unwrap();
    eve.trust_device(&bob.identity(), &bob.signature_public_key());
    eve.trust_device(&alice.identity(), &alice.signature_public_key());
    eve.join(out.welcome.as_ref().unwrap()).unwrap();
    let out = bob
        .add_members(&group_id, &carol.key_packages(1).unwrap())
        .unwrap();
    assert_eq!(carol.join(out.welcome.as_ref().unwrap()).err(), refused);

    // Who Lens removed can't be added again.
    alice.forget_device(b"carol-phone");
    let group2 = alice.create_group().unwrap();
    assert_eq!(
        alice
            .add_members(&group2, &carol.key_packages(1).unwrap())
            .err(),
        refused
    );
    // And the devices a phone knows survive a reload.
    let mut bob = Device::load(&bob.save()).unwrap();
    let group3 = bob.create_group().unwrap();
    bob.add_members(&group3, &eve.key_packages(1).unwrap())
        .unwrap();
}

// B68.29 — a second device approved by one the person has, and the backup sealed under their recovery code.

/// What Lens checks an approval against (internal/economy/chat_devices.go ChatDeviceApprovalMessage).
fn lens_approval_message(challenge: &str, new_key: &[u8]) -> Vec<u8> {
    use base64_url_for_test as b64;
    format!("talyvor-chat-device-v1:{challenge}:{}", b64(new_key)).into_bytes()
}

fn base64_url_for_test(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..=chunk.len() {
            out.push(A[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

#[test]
fn a_device_approves_a_new_one_over_lens_challenge_and_nothing_else() {
    use openmls_traits::crypto::OpenMlsCrypto as _;
    let old = device("old-phone");
    let new = device("new-phone");
    let challenge = "q0Zb3h-Lp_9xY2";
    let signature = old
        .approve_device(challenge.as_bytes(), &new.signature_public_key())
        .expect("approve");
    openmls_rust_crypto::RustCrypto::default()
        .verify_signature(
            openmls_traits::types::SignatureScheme::ED25519,
            &lens_approval_message(challenge, &new.signature_public_key()),
            &old.signature_public_key(),
            &signature,
        )
        .expect("Lens's check passes");
    // Nothing but a base64url challenge and a 32-byte key: the key can't be made to sign another message.
    assert_eq!(
        old.approve_device(b"a:b", &new.signature_public_key()),
        Err(Error::BadCall)
    );
    assert_eq!(
        old.approve_device(b"", &new.signature_public_key()),
        Err(Error::BadCall)
    );
    assert_eq!(
        old.approve_device(challenge.as_bytes(), &[7; 31]),
        Err(Error::BadCall)
    );
    assert_eq!(
        old.approve_device(challenge.as_bytes(), &old.signature_public_key()),
        Err(Error::BadCall)
    );
}

#[test]
fn a_backup_opens_with_the_recovery_code_and_a_wrong_code_restores_nothing() {
    let code = b"7KQ2M9XHB4TRWZ1C6PDF3NJ8VG5S0AYE";
    let mut old = device("old-phone");
    assert!(old.seal_backup(b"history").is_err(), "no code, no backup");
    old.set_backup_secret(code).expect("code");
    assert_eq!(old.set_backup_secret(b"short"), Err(Error::BadCall));
    let sealed = old.seal_backup(b"Lunch at one?").expect("seal");
    assert!(
        !sealed.windows(13).any(|w| w == b"Lunch at one?"),
        "the backup is sealed"
    );
    assert_ne!(
        sealed,
        old.seal_backup(b"Lunch at one?").unwrap(),
        "a fresh salt and nonce each time"
    );

    // A new phone: a wrong code, a changed byte, or a backup cut short open nothing and leave it without a code.
    let mut new = device("new-phone");
    assert!(new
        .open_backup(b"7KQ2M9XHB4TRWZ1C6PDF3NJ8VG5S0AYF", &sealed)
        .is_err());
    let mut altered = sealed.clone();
    *altered.last_mut().unwrap() ^= 1;
    assert!(new.open_backup(code, &altered).is_err());
    assert!(new.open_backup(code, &sealed[..20]).is_err());
    assert!(
        new.seal_backup(b"x").is_err(),
        "a refused restore sets no code"
    );

    // The right code: the history, and the new phone backs up under the same code from now on.
    assert_eq!(
        new.open_backup(code, &sealed).expect("open"),
        b"Lunch at one?"
    );
    let again = new.seal_backup(b"and more").expect("seal");
    let mut third = device("third-phone");
    assert_eq!(third.open_backup(code, &again).expect("open"), b"and more");

    // The code survives the phone's saved state; the device's own keys never go in a backup.
    let reloaded = Device::load(&new.save()).expect("load");
    assert!(reloaded.seal_backup(b"x").is_ok());
    let key = new.signature_public_key();
    assert!(!again.windows(key.len()).any(|w| w == key.as_slice()));
}

#[test]
fn a_device_signs_its_persons_code_and_another_checks_it_by_their_key() {
    let mine = device("maya-phone");
    let theirs = device("dana-phone");
    let fingerprint = [9u8; 32];
    let signature = mine.sign_code(b"maya.lind", &fingerprint).expect("sign");
    let key = mine.signature_public_key();
    assert!(verify_code(&key, b"maya.lind", &fingerprint, &signature));
    // Another handle, another fingerprint, or another device's key: not this code.
    assert!(!verify_code(&key, b"maya_lind", &fingerprint, &signature));
    assert!(!verify_code(&key, b"maya.lind", &[8u8; 32], &signature));
    assert!(!verify_code(
        &theirs.signature_public_key(),
        b"maya.lind",
        &fingerprint,
        &signature
    ));
    assert!(!verify_code(
        &key,
        b"maya.lind",
        &fingerprint,
        &signature[..63]
    ));
    // Only a handle and a 32-byte fingerprint: the key can't be made to sign an approval or anything else.
    assert_eq!(mine.sign_code(b"a:b", &fingerprint), Err(Error::BadCall));
    assert_eq!(mine.sign_code(b"", &fingerprint), Err(Error::BadCall));
    assert_eq!(
        mine.sign_code(&[b'a'; 31], &fingerprint),
        Err(Error::BadCall)
    );
    assert_eq!(mine.sign_code(b"maya", &[9u8; 31]), Err(Error::BadCall));
}

#[test]
fn a_call_key_is_the_chats_and_a_new_member_moves_it() {
    // B68.50: members derive one call key; a device outside the chat derives none, even knowing the group id.
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    let mut carol = device("carol-phone");
    introduce(&mut [&mut alice, &mut bob, &mut carol]);
    let group_id = group(&mut alice, &mut [&mut bob]);
    let key = alice
        .export_secret(&group_id, CALL_KEY_LABEL, b"call", 32)
        .unwrap();
    assert_eq!(
        bob.export_secret(&group_id, CALL_KEY_LABEL, b"call", 32)
            .unwrap(),
        key
    );
    assert_eq!(
        carol.export_secret(&group_id, CALL_KEY_LABEL, b"call", 32),
        Err(Error::UnknownGroup)
    );

    // Carol joins during the call: a new epoch, so a new key, the same for all three and unlike the one before.
    let out = alice
        .add_members(&group_id, &carol.key_packages(1).unwrap())
        .unwrap();
    alice.merge_pending_commit(&group_id).unwrap();
    bob.receive(&out.commit).unwrap();
    carol.join(out.welcome.as_ref().unwrap()).unwrap();
    let next = alice
        .export_secret(&group_id, CALL_KEY_LABEL, b"call", 32)
        .unwrap();
    assert_ne!(next, key);
    for member in [&bob, &carol] {
        assert_eq!(
            member
                .export_secret(&group_id, CALL_KEY_LABEL, b"call", 32)
                .unwrap(),
            next
        );
    }
}

/// B68.86 — Carol leaves: her device proposes its own Remove and forgets the group. Alice and Bob both read it and
/// both commit it; Lens takes Bob's and answers Alice's 409, so it is committed once and Alice's is left to Bob's.
#[test]
fn a_member_leaves_by_its_own_remove_committed_once_by_whoever_reads_it_first() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    let mut carol = device("carol-phone");
    introduce(&mut [&mut alice, &mut bob, &mut carol]);
    let group_id = group(&mut alice, &mut [&mut bob, &mut carol]);

    let leaving = carol.leave(&group_id).unwrap();
    // Lens reads who asks to leave from its public part.
    assert_eq!(wire_format(&leaving), WireFormat::PublicMessage);
    carol.forget_group(&group_id).unwrap();
    assert_eq!(carol.is_member(&group_id), Err(Error::UnknownGroup));

    let asked = Received::Leaving {
        sender: b"carol-phone".to_vec(),
    };
    assert_eq!(alice.receive(&leaving).unwrap(), asked);
    assert_eq!(bob.receive(&leaving).unwrap(), asked);
    // The ask is kept with the group's state until it is committed.
    let mut bob = Device::load(&bob.save()).unwrap();

    let bobs = bob.commit_leaves(&group_id).unwrap();
    assert_eq!(wire_format(&bobs.commit), WireFormat::PublicMessage);
    assert_eq!(bobs.welcome, None);
    let alices = alice.commit_leaves(&group_id).unwrap();
    assert_eq!(
        bob.receive(&bobs.commit).unwrap(),
        Received::OwnCommit { epoch: 2 }
    );
    alice.discard_pending_commit(&group_id).unwrap();
    assert_eq!(
        alice.receive(&bobs.commit).unwrap(),
        Received::Commit {
            sender: Some(b"bob-phone".to_vec()),
            added: vec![],
            removed: vec![b"carol-phone".to_vec()],
            removed_me: false,
            epoch: 2,
        }
    );
    // Committed once: nothing is left to commit, and the Commit Lens refused is refused by Bob too.
    assert_eq!(
        alice.commit_leaves(&group_id),
        Err(Error::Refused("nobody asked to leave"))
    );
    assert!(matches!(
        bob.receive(&alices.commit),
        Err(Error::Refused(_))
    ));
    assert_eq!(
        alice.members(&group_id).unwrap(),
        vec![b"alice-phone".to_vec(), b"bob-phone".to_vec()]
    );

    // Carol's phone reads nothing after: not the Commit, not the next message.
    let after = alice.encrypt(&group_id, b"carol has gone").unwrap();
    assert_eq!(carol.receive(&bobs.commit), Err(Error::UnknownGroup));
    assert_eq!(carol.receive(&after), Err(Error::UnknownGroup));
    assert_eq!(
        bob.receive(&after).unwrap(),
        application(b"alice-phone", b"carol has gone")
    );
}

/// B68.86 — a device that leaves without forgetting still opens nothing of the epoch its Remove made.
#[test]
fn a_member_who_left_cannot_decrypt_the_next_epoch() {
    let mut alice = device("alice-phone");
    let mut bob = device("bob-phone");
    introduce(&mut [&mut alice, &mut bob]);
    let group_id = group(&mut alice, &mut [&mut bob]);

    let leaving = bob.leave(&group_id).unwrap();
    assert!(matches!(
        alice.receive(&leaving),
        Ok(Received::Leaving { .. })
    ));
    let out = alice.commit_leaves(&group_id).unwrap();
    alice.merge_pending_commit(&group_id).unwrap();
    match bob.receive(&out.commit).unwrap() {
        Received::Commit { removed_me, .. } => assert!(removed_me),
        other => panic!("expected a Commit, got {other:?}"),
    }
    let after = alice.encrypt(&group_id, b"just me").unwrap();
    assert_eq!(bob.receive(&after), Err(Error::NotAMember));
}
