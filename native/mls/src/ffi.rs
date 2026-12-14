//! B68.28 — the app's way in: one call for Swift (a C function) and for Kotlin (JNI).
//!
//! A [`Session`] holds at most one [`Device`]. Every call names an operation and passes its
//! arguments as a list of byte strings, each a 4-byte big-endian length and its bytes; the answer is
//! a list the same way. Only the app's native module calls this: the saved state, which holds the
//! private keys, goes from here to the phone's key store and never to JavaScript. Nothing here logs,
//! and a refusal carries only [`Error`]'s words.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Mutex;

use crate::{Device, Error, Received, Result};

/// The operations, as the native modules number them.
pub mod op {
    /// `[identity]` → `[]`: a new device, replacing none (a session holds one).
    pub const CREATE: u32 = 1;
    /// `[state]` → `[]`: the device `SAVE` wrote.
    pub const LOAD: u32 = 2;
    /// `[]` → `[state]`: every key and group, for the key store only.
    pub const SAVE: u32 = 3;
    /// `[]` → `[identity, signature public key, credential]`.
    pub const WHO: u32 = 4;
    /// `[count as 4 bytes]` → one-time key packages.
    pub const KEY_PACKAGES: u32 = 5;
    /// `[]` → `[last-resort key package]`.
    pub const LAST_RESORT_KEY_PACKAGE: u32 = 6;
    /// `[credential, signature public key]` → `[identity]`: a device Lens vouches for.
    pub const TRUST: u32 = 7;
    /// `[identity]` → `[]`.
    pub const FORGET: u32 = 8;
    /// `[]` → `[group id]`.
    pub const CREATE_GROUP: u32 = 9;
    /// `[group id, key package…]` → `[commit, welcome]`.
    pub const ADD_MEMBERS: u32 = 10;
    /// `[group id, identity…]` → `[commit]` or `[commit, welcome]`.
    pub const REMOVE_MEMBERS: u32 = 11;
    /// `[group id]` → `[epoch]`.
    pub const MERGE_PENDING_COMMIT: u32 = 12;
    /// `[group id]` → `[]`.
    pub const DISCARD_PENDING_COMMIT: u32 = 13;
    /// `[welcome]` → `[group id]`.
    pub const JOIN: u32 = 14;
    /// `[group id, plaintext]` → `[message]`.
    pub const ENCRYPT: u32 = 15;
    /// `[message]` → `["application", sender, plaintext]`, `["commit", epoch, removed me (1 byte),
    /// sender, added (a list), removed (a list)]`, `["own_commit", epoch]`, `["own"]` or `["leaving", sender]`
    /// (B68.86: commit it with `COMMIT_LEAVES`).
    pub const RECEIVE: u32 = 16;
    /// `[group id, label, context, length as 4 bytes]` → `[secret]`.
    pub const EXPORT_SECRET: u32 = 17;
    /// `[group id]` → identities.
    pub const MEMBERS: u32 = 18;
    /// `[group id]` → `[epoch]`.
    pub const EPOCH: u32 = 19;
    /// `[challenge, new device's signature key]` → `[signature]`: B68.29's approval of a new device.
    pub const APPROVE_DEVICE: u32 = 20;
    /// `[secret]` → `[]`: the recovery code backups are sealed under.
    pub const SET_BACKUP_SECRET: u32 = 21;
    /// `[history]` → `[sealed backup]`.
    pub const SEAL_BACKUP: u32 = 22;
    /// `[secret, sealed backup]` → `[history]`; a wrong secret opens nothing.
    pub const OPEN_BACKUP: u32 = 23;
    /// `[handle, fingerprint]` → `[signature]`: B68.32, this device's signature over its person's code.
    pub const SIGN_CODE: u32 = 24;
    /// `[signature key, handle, fingerprint, signature]` → `[1 byte: 1 when it is that device's]`.
    pub const VERIFY_CODE: u32 = 25;
    /// `[challenge, device id]` → `[signature]`: B50.74, this device opens a session with Lens (B50.73).
    pub const SIGN_SESSION: u32 = 26;
    /// `[group id]` → `[proposal]`: B68.86, this device's Remove of itself, for another member to commit.
    pub const LEAVE: u32 = 27;
    /// `[group id]` → `[]`: B68.86, the group's keys and state are forgotten on this device.
    pub const FORGET_GROUP: u32 = 28;
    /// `[group id]` → `[commit]`: B68.86, the asks to leave this device received, committed; pending as `ADD_MEMBERS`.
    pub const COMMIT_LEAVES: u32 = 29;
    /// `[pairing id, the computer's signature key]` → `[signature]`: B68.59, this device links a
    /// computer to its person's chats (Lens B68.55's ChatWebLinkMessage).
    pub const LINK_WEB: u32 = 30;
    /// `[request id, site id, redirect address]` → `[signature]`: B68.59, this device signs its person
    /// in to a site (Lens B68.58's SignInApprovalMessage).
    pub const SIGN_IN: u32 = 31;
}

/// One device, behind a lock: a native module may call from any thread.
#[derive(Default)]
pub struct Session(Mutex<Option<Device>>);

impl Session {
    /// Runs `op` over `input`, an encoded list; answers an encoded list. A panic is a refusal.
    pub fn call(&self, op: u32, input: &[u8]) -> Result<Vec<u8>> {
        let mut device = self.0.lock().unwrap_or_else(|e| e.into_inner());
        catch_unwind(AssertUnwindSafe(|| {
            let args = decode(input)?;
            run(&mut device, op, &args).map(|out| encode(&out))
        }))
        .unwrap_or(Err(Error::Mls("panic")))
    }
}

/// A list of byte strings, each a 4-byte big-endian length and its bytes.
pub fn encode(items: &[Vec<u8>]) -> Vec<u8> {
    let mut out = Vec::with_capacity(items.iter().map(|i| i.len() + 4).sum());
    for item in items {
        out.extend_from_slice(&(item.len() as u32).to_be_bytes());
        out.extend_from_slice(item);
    }
    out
}

/// The list [`encode`] wrote.
pub fn decode(mut bytes: &[u8]) -> Result<Vec<&[u8]>> {
    let mut items = Vec::new();
    while !bytes.is_empty() {
        if bytes.len() < 4 {
            return Err(Error::BadCall);
        }
        let len = u32::from_be_bytes(bytes[..4].try_into().expect("4 bytes")) as usize;
        if bytes.len() - 4 < len {
            return Err(Error::BadCall);
        }
        items.push(&bytes[4..4 + len]);
        bytes = &bytes[4 + len..];
    }
    Ok(items)
}

fn u32_of(bytes: &[u8]) -> Result<u32> {
    Ok(u32::from_be_bytes(
        bytes.try_into().map_err(|_| Error::BadCall)?,
    ))
}

fn run(slot: &mut Option<Device>, op: u32, args: &[&[u8]]) -> Result<Vec<Vec<u8>>> {
    let arg = |i: usize| args.get(i).copied().ok_or(Error::BadCall);
    match op {
        op::CREATE => {
            *slot = Some(Device::create(arg(0)?)?);
            return Ok(vec![]);
        }
        op::LOAD => {
            *slot = Some(Device::load(arg(0)?)?);
            return Ok(vec![]);
        }
        // Checking someone's code needs no device of this phone's.
        op::VERIFY_CODE => {
            let ok = crate::verify_code(arg(0)?, arg(1)?, arg(2)?, arg(3)?);
            return Ok(vec![vec![ok as u8]]);
        }
        _ => {}
    }
    let device = slot.as_mut().ok_or(Error::NoDevice)?;
    Ok(match op {
        op::SAVE => vec![device.save()],
        op::WHO => vec![
            device.identity(),
            device.signature_public_key(),
            device.credential()?,
        ],
        op::KEY_PACKAGES => device.key_packages(u32_of(arg(0)?)?.min(100) as usize)?,
        op::LAST_RESORT_KEY_PACKAGE => vec![device.last_resort_key_package()?],
        op::TRUST => vec![device.trust_credential(arg(0)?, arg(1)?)?],
        op::FORGET => {
            device.forget_device(arg(0)?);
            vec![]
        }
        op::CREATE_GROUP => vec![device.create_group()?],
        op::ADD_MEMBERS => {
            let packages: Vec<Vec<u8>> = args[1..].iter().map(|p| p.to_vec()).collect();
            let out = device.add_members(arg(0)?, &packages)?;
            [Some(out.commit), out.welcome]
                .into_iter()
                .flatten()
                .collect()
        }
        op::REMOVE_MEMBERS => {
            let identities: Vec<Vec<u8>> = args[1..].iter().map(|p| p.to_vec()).collect();
            let out = device.remove_members(arg(0)?, &identities)?;
            [Some(out.commit), out.welcome]
                .into_iter()
                .flatten()
                .collect()
        }
        op::MERGE_PENDING_COMMIT => {
            vec![device.merge_pending_commit(arg(0)?)?.to_be_bytes().to_vec()]
        }
        op::DISCARD_PENDING_COMMIT => {
            device.discard_pending_commit(arg(0)?)?;
            vec![]
        }
        op::JOIN => vec![device.join(arg(0)?)?],
        op::ENCRYPT => vec![device.encrypt(arg(0)?, arg(1)?)?],
        op::RECEIVE => match device.receive(arg(0)?)? {
            Received::Application { sender, plaintext } => {
                vec![b"application".to_vec(), sender, plaintext]
            }
            Received::Commit {
                sender,
                added,
                removed,
                removed_me,
                epoch,
            } => vec![
                b"commit".to_vec(),
                epoch.to_be_bytes().to_vec(),
                vec![u8::from(removed_me)],
                sender.unwrap_or_default(),
                encode(&added),
                encode(&removed),
            ],
            Received::OwnCommit { epoch } => {
                vec![b"own_commit".to_vec(), epoch.to_be_bytes().to_vec()]
            }
            Received::Own => vec![b"own".to_vec()],
            Received::Leaving { sender } => vec![b"leaving".to_vec(), sender],
        },
        op::EXPORT_SECRET => {
            let label = std::str::from_utf8(arg(1)?).map_err(|_| Error::BadCall)?;
            let length = u32_of(arg(3)?)?.min(64) as usize;
            vec![device.export_secret(arg(0)?, label, arg(2)?, length)?]
        }
        op::MEMBERS => device.members(arg(0)?)?,
        op::EPOCH => vec![device.epoch(arg(0)?)?.to_be_bytes().to_vec()],
        op::APPROVE_DEVICE => vec![device.approve_device(arg(0)?, arg(1)?)?],
        op::SET_BACKUP_SECRET => {
            device.set_backup_secret(arg(0)?)?;
            vec![]
        }
        op::SEAL_BACKUP => vec![device.seal_backup(arg(0)?)?],
        op::OPEN_BACKUP => vec![device.open_backup(arg(0)?, arg(1)?)?],
        op::SIGN_CODE => vec![device.sign_code(arg(0)?, arg(1)?)?],
        op::SIGN_SESSION => vec![device.sign_session(arg(0)?, arg(1)?)?],
        op::LEAVE => vec![device.leave(arg(0)?)?],
        op::FORGET_GROUP => {
            device.forget_group(arg(0)?)?;
            vec![]
        }
        op::COMMIT_LEAVES => {
            let out = device.commit_leaves(arg(0)?)?;
            [Some(out.commit), out.welcome]
                .into_iter()
                .flatten()
                .collect()
        }
        op::LINK_WEB => vec![device.link_web(arg(0)?, arg(1)?)?],
        op::SIGN_IN => vec![device.sign_in(arg(0)?, arg(1)?, arg(2)?)?],
        _ => return Err(Error::BadCall),
    })
}

/// Bytes handed to Swift; it gives them back to [`talyvor_mls_buffer_free`].
#[repr(C)]
pub struct TalyvorMlsBuffer {
    pub data: *mut u8,
    pub len: usize,
}

impl TalyvorMlsBuffer {
    fn from(bytes: Vec<u8>) -> Self {
        let mut bytes = bytes.into_boxed_slice();
        let out = Self {
            data: bytes.as_mut_ptr(),
            len: bytes.len(),
        };
        std::mem::forget(bytes);
        out
    }
}

/// A new session with no device. Freed with [`talyvor_mls_free`].
#[no_mangle]
pub extern "C" fn talyvor_mls_new() -> *mut Session {
    Box::into_raw(Box::default())
}

/// Frees a session from [`talyvor_mls_new`], and the device in it.
///
/// # Safety
/// `session` is null or came from [`talyvor_mls_new`] and is not used again.
#[no_mangle]
pub unsafe extern "C" fn talyvor_mls_free(session: *mut Session) {
    if !session.is_null() {
        drop(Box::from_raw(session));
    }
}

/// Runs `op` over the encoded list at `input`. Answers 0 with the encoded answer in `out`, or 1 with
/// the refusal's words, UTF-8, in `out`. `out` goes back to [`talyvor_mls_buffer_free`] either way.
///
/// # Safety
/// `session` came from [`talyvor_mls_new`]; `input` points at `len` readable bytes (or `len` is 0);
/// `out` is writable.
#[no_mangle]
pub unsafe extern "C" fn talyvor_mls_call(
    session: *const Session,
    op: u32,
    input: *const u8,
    len: usize,
    out: *mut TalyvorMlsBuffer,
) -> i32 {
    if session.is_null() || out.is_null() || (input.is_null() && len != 0) {
        return 1;
    }
    let input = if len == 0 {
        &[][..]
    } else {
        std::slice::from_raw_parts(input, len)
    };
    let (status, bytes) = match (*session).call(op, input) {
        Ok(bytes) => (0, bytes),
        Err(err) => (1, err.to_string().into_bytes()),
    };
    *out = TalyvorMlsBuffer::from(bytes);
    status
}

/// Wipes and frees bytes [`talyvor_mls_call`] handed out: a saved state holds private keys.
///
/// # Safety
/// `buffer` came from [`talyvor_mls_call`] and is not used again.
#[no_mangle]
pub unsafe extern "C" fn talyvor_mls_buffer_free(buffer: TalyvorMlsBuffer) {
    if buffer.data.is_null() {
        return;
    }
    let mut bytes = Box::from_raw(std::ptr::slice_from_raw_parts_mut(buffer.data, buffer.len));
    bytes.fill(0);
    drop(bytes);
}

/// The same for Kotlin: `com.talyvor.mls.MlsNative`.
#[cfg(target_os = "android")]
mod jni_exports {
    use jni::objects::{JByteArray, JClass};
    use jni::sys::{jbyteArray, jint, jlong};
    use jni::JNIEnv;

    use super::Session;

    #[no_mangle]
    pub extern "system" fn Java_com_talyvor_mls_MlsNative_open(
        _env: JNIEnv,
        _class: JClass,
    ) -> jlong {
        Box::into_raw(Box::<Session>::default()) as jlong
    }

    #[no_mangle]
    pub extern "system" fn Java_com_talyvor_mls_MlsNative_close(
        _env: JNIEnv,
        _class: JClass,
        session: jlong,
    ) {
        if session != 0 {
            // SAFETY: the handle came from open and Kotlin closes it once.
            drop(unsafe { Box::from_raw(session as *mut Session) });
        }
    }

    /// Throws IllegalStateException with the refusal's words when the call is refused.
    #[no_mangle]
    pub extern "system" fn Java_com_talyvor_mls_MlsNative_call<'local>(
        mut env: JNIEnv<'local>,
        _class: JClass<'local>,
        session: jlong,
        op: jint,
        input: JByteArray<'local>,
    ) -> jbyteArray {
        let refuse = |env: &mut JNIEnv, words: &str| {
            let _ = env.throw_new("java/lang/IllegalStateException", words);
            std::ptr::null_mut()
        };
        if session == 0 {
            return refuse(&mut env, "no session");
        }
        let Ok(mut bytes) = env.convert_byte_array(&input) else {
            return refuse(&mut env, "the call's arguments are not what it takes");
        };
        // SAFETY: the handle came from open and is not closed while Kotlin calls with it.
        let session = unsafe { &*(session as *const Session) };
        let answer = session.call(op as u32, &bytes);
        bytes.fill(0);
        match answer {
            Ok(mut out) => {
                let array = env.byte_array_from_slice(&out);
                out.fill(0);
                match array {
                    Ok(array) => array.into_raw(),
                    Err(_) => refuse(&mut env, "out of memory"),
                }
            }
            Err(err) => refuse(&mut env, &err.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(session: &Session, op: u32, args: &[&[u8]]) -> Result<Vec<Vec<u8>>> {
        let args: Vec<Vec<u8>> = args.iter().map(|a| a.to_vec()).collect();
        let out = session.call(op, &encode(&args))?;
        Ok(decode(&out)?.into_iter().map(<[u8]>::to_vec).collect())
    }

    /// Two sessions, as two phones' native modules hold them: registered, a group, a message each
    /// way, and the state carried through save and load.
    #[test]
    fn two_sessions_exchange_messages_through_the_call() {
        let (alice, bob) = (Session::default(), Session::default());
        assert_eq!(call(&alice, op::SAVE, &[]), Err(Error::NoDevice));
        call(&alice, op::CREATE, &[b"alice-phone"]).unwrap();
        call(&bob, op::CREATE, &[b"bob-phone"]).unwrap();
        let who_a = call(&alice, op::WHO, &[]).unwrap();
        let who_b = call(&bob, op::WHO, &[]).unwrap();
        assert_eq!(who_a[0], b"alice-phone");
        assert_eq!(
            call(&alice, op::TRUST, &[&who_b[2], &who_b[1]]).unwrap(),
            vec![b"bob-phone".to_vec()]
        );
        call(&bob, op::TRUST, &[&who_a[2], &who_a[1]]).unwrap();
        // A device listed later under an identity already trusted (this phone's own, or Bob's) is
        // refused: it can't take the identity over.
        assert_eq!(
            call(&bob, op::TRUST, &[&who_b[2], &who_a[1]]),
            Err(Error::Refused("that identity is another device's"))
        );
        let mallory = Session::default();
        call(&mallory, op::CREATE, &[b"bob-phone"]).unwrap();
        let who_m = call(&mallory, op::WHO, &[]).unwrap();
        assert_eq!(
            call(&alice, op::TRUST, &[&who_m[2], &who_m[1]]),
            Err(Error::Refused("that identity is another device's"))
        );
        assert_eq!(
            call(&alice, op::TRUST, &[&who_b[2], &who_b[1]]).unwrap(),
            vec![b"bob-phone".to_vec()]
        );

        let packages = call(&bob, op::KEY_PACKAGES, &[&2u32.to_be_bytes()]).unwrap();
        assert_eq!(packages.len(), 2);
        let group = call(&alice, op::CREATE_GROUP, &[]).unwrap().remove(0);
        let out = call(&alice, op::ADD_MEMBERS, &[&group, &packages[0]]).unwrap();
        assert_eq!(out.len(), 2);
        call(&alice, op::MERGE_PENDING_COMMIT, &[&group]).unwrap();
        assert_eq!(
            call(&bob, op::JOIN, &[&out[1]]).unwrap(),
            vec![group.clone()]
        );

        let sent = call(&alice, op::ENCRYPT, &[&group, b"hello bob"])
            .unwrap()
            .remove(0);
        assert_eq!(
            call(&bob, op::RECEIVE, &[&sent]).unwrap(),
            vec![
                b"application".to_vec(),
                b"alice-phone".to_vec(),
                b"hello bob".to_vec()
            ]
        );

        let state = call(&bob, op::SAVE, &[]).unwrap().remove(0);
        let bob = Session::default();
        call(&bob, op::LOAD, &[&state]).unwrap();
        let reply = call(&bob, op::ENCRYPT, &[&group, b"hi alice"])
            .unwrap()
            .remove(0);
        assert_eq!(
            call(&alice, op::RECEIVE, &[&reply]).unwrap()[2],
            b"hi alice"
        );
        assert_eq!(
            call(&alice, op::RECEIVE, &[&reply]).map(|_| ()),
            Err(Error::Refused("could not verify or decrypt"))
        );
    }

    #[test]
    fn one_session_signs_a_code_and_another_checks_it() {
        let (maya, dana) = (Session::default(), Session::default());
        call(&maya, op::CREATE, &[b"maya-phone"]).unwrap();
        call(&dana, op::CREATE, &[b"dana-phone"]).unwrap();
        let key = call(&maya, op::WHO, &[]).unwrap().remove(1);
        let fingerprint = [4u8; 32];
        let signature = call(&maya, op::SIGN_CODE, &[b"maya", &fingerprint])
            .unwrap()
            .remove(0);
        let check = |handle: &[u8], fp: &[u8]| {
            call(&dana, op::VERIFY_CODE, &[&key, handle, fp, &signature]).unwrap()
        };
        let no_device = Session::default();
        assert_eq!(
            call(
                &no_device,
                op::VERIFY_CODE,
                &[&key, b"maya", &fingerprint, &signature]
            )
            .unwrap(),
            vec![vec![1]]
        );
        assert_eq!(check(b"maya", &fingerprint), vec![vec![1]]);
        assert_eq!(check(b"dana", &fingerprint), vec![vec![0]]);
        assert_eq!(check(b"maya", &[5u8; 32]), vec![vec![0]]);
        assert_eq!(
            call(&maya, op::SIGN_CODE, &[b"maya", &[4u8; 8]]),
            Err(Error::BadCall)
        );
    }

    /// B50.74 — the device signs exactly Lens's ChatDeviceSessionMessage, so Lens can check it by
    /// the key the device registered with.
    #[test]
    fn one_session_signs_a_device_session_lens_checks_by_its_key() {
        use openmls_rust_crypto::RustCrypto;
        use openmls_traits::crypto::OpenMlsCrypto as _;
        use openmls_traits::types::SignatureScheme;
        let maya = Session::default();
        call(&maya, op::CREATE, &[b"maya-phone"]).unwrap();
        let key = call(&maya, op::WHO, &[]).unwrap().remove(1);
        let signature = call(&maya, op::SIGN_SESSION, &[b"Ch4l-l_enge", b"cdev_7Kq"])
            .unwrap()
            .remove(0);
        let lens_checks = |message: &[u8]| {
            RustCrypto::default()
                .verify_signature(SignatureScheme::ED25519, message, &key, &signature)
                .is_ok()
        };
        assert!(lens_checks(
            b"talyvor-chat-device-session-v1:Ch4l-l_enge:cdev_7Kq"
        ));
        assert!(!lens_checks(
            b"talyvor-chat-device-session-v1:Ch4l-l_enge:cdev_other"
        ));
        // Only a challenge and a device id: no colon or empty part can make it sign anything else.
        for args in [
            [&b"a:b"[..], b"cdev_7Kq"],
            [b"Ch4l", b"cdev:7Kq"],
            [b"", b"cdev_7Kq"],
            [b"Ch4l", b""],
        ] {
            assert_eq!(call(&maya, op::SIGN_SESSION, &args), Err(Error::BadCall));
        }
    }

    /// B68.59 — linking a computer (screen 9): the device signs exactly Lens's ChatWebLinkMessage,
    /// the pairing id and the computer's key from its code, and nothing else.
    #[test]
    fn link_web_signs_exactly_the_pairing_and_the_computers_key() {
        use openmls_rust_crypto::RustCrypto;
        use openmls_traits::crypto::OpenMlsCrypto as _;
        use openmls_traits::types::SignatureScheme;
        let maya = Session::default();
        call(&maya, op::CREATE, &[b"maya-phone"]).unwrap();
        let key = call(&maya, op::WHO, &[]).unwrap().remove(1);
        let web = [7u8; 32];
        let signature = call(&maya, op::LINK_WEB, &[b"cwp_Pa1r-ing_", &web])
            .unwrap()
            .remove(0);
        let lens_checks = |message: &[u8]| {
            RustCrypto::default()
                .verify_signature(SignatureScheme::ED25519, message, &key, &signature)
                .is_ok()
        };
        let web_b64 = crate::encode_base64url(&web);
        assert!(lens_checks(
            format!("talyvor-chat-web-link-v1:cwp_Pa1r-ing_:{web_b64}").as_bytes()
        ));
        assert!(!lens_checks(
            format!("talyvor-chat-web-link-v1:cwp_other:{web_b64}").as_bytes()
        ));
        // A pairing id of base64url letters and another device's 32-byte key: nothing else is signed.
        for args in [
            [&b"cwp:x"[..], &web[..]],
            [b"", &web[..]],
            [b"cwp_x", &[7u8; 31][..]],
            [b"cwp_x", &key[..]],
        ] {
            assert_eq!(call(&maya, op::LINK_WEB, &args), Err(Error::BadCall));
        }
    }

    /// B68.59 — Sign in with Talyvor (screen 9): the device signs exactly Lens's
    /// SignInApprovalMessage, the request, the site and the address the browser goes back to.
    #[test]
    fn sign_in_signs_exactly_the_request_the_site_and_its_address() {
        use openmls_rust_crypto::RustCrypto;
        use openmls_traits::crypto::OpenMlsCrypto as _;
        use openmls_traits::types::SignatureScheme;
        let maya = Session::default();
        call(&maya, op::CREATE, &[b"maya-phone"]).unwrap();
        let key = call(&maya, op::WHO, &[]).unwrap().remove(1);
        let back = b"https://paperly.example/callback?x=1";
        let signature = call(&maya, op::SIGN_IN, &[b"sir_R3q", b"sis_S1te", back])
            .unwrap()
            .remove(0);
        let lens_checks = |message: &[u8]| {
            RustCrypto::default()
                .verify_signature(SignatureScheme::ED25519, message, &key, &signature)
                .is_ok()
        };
        assert!(lens_checks(
            b"talyvor-sign-in-v1:sir_R3q:sis_S1te:https://paperly.example/callback?x=1"
        ));
        assert!(!lens_checks(
            b"talyvor-sign-in-v1:sir_R3q:sis_S1te:https://evil.example/callback?x=1"
        ));
        // Ids of base64url letters and a web address of visible letters: nothing else is signed.
        for args in [
            [&b"sir:R3q"[..], b"sis_S1te", back],
            [b"sir_R3q", b"sis:S1te", back],
            [b"", b"sis_S1te", back],
            [b"sir_R3q", b"sis_S1te", b"paperly.example/callback"],
            [b"sir_R3q", b"sis_S1te", b"https://paperly.example/a b"],
            [b"sir_R3q", b"sis_S1te", b"https://"],
        ] {
            assert_eq!(call(&maya, op::SIGN_IN, &args), Err(Error::BadCall));
        }
        assert_eq!(
            call(&maya, op::SIGN_IN, &[b"sir_R3q", b"sis_S1te"]),
            Err(Error::BadCall)
        );
    }

    #[test]
    fn a_bad_call_is_refused_and_changes_nothing() {
        let session = Session::default();
        assert_eq!(
            session.call(op::CREATE, &[0, 0, 0, 9, 1]),
            Err(Error::BadCall)
        );
        assert_eq!(call(&session, 999, &[]), Err(Error::NoDevice));
        call(&session, op::CREATE, &[b"phone"]).unwrap();
        assert_eq!(call(&session, 999, &[]), Err(Error::BadCall));
        assert_eq!(
            call(&session, op::ENCRYPT, &[b"no such group", b"x"]),
            Err(Error::UnknownGroup)
        );
        assert_eq!(
            call(&session, op::LOAD, &[b"not a state"]),
            Err(Error::BadState)
        );
        assert_eq!(call(&session, op::WHO, &[]).unwrap()[0], b"phone");
    }

    #[test]
    fn the_c_call_answers_a_refusal_in_words() {
        let session = talyvor_mls_new();
        let mut out = TalyvorMlsBuffer {
            data: std::ptr::null_mut(),
            len: 0,
        };
        // SAFETY: a fresh session, an empty input and a writable buffer, each freed once.
        unsafe {
            assert_eq!(
                talyvor_mls_call(session, op::SAVE, std::ptr::null(), 0, &mut out),
                1
            );
            let words = std::slice::from_raw_parts(out.data, out.len).to_vec();
            talyvor_mls_buffer_free(out);
            talyvor_mls_free(session);
            assert_eq!(words, b"this phone has no chat device yet");
        }
    }
}
