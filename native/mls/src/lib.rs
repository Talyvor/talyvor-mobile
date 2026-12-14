//! Talyvor Chat's end-to-end encryption on the phone: OpenMLS (RFC 9420), ciphersuite 1.
//!
//! One [`Device`] is one phone's member of every chat it is in. It makes its credential and key
//! packages, creates and joins groups, adds and removes members, encrypts and decrypts, and exports
//! secrets for media and call keys. It never touches the network: every message it makes is handed
//! to the app, which sends it to Lens's delivery service, and every message from Lens is handed back.
//!
//! Handshakes (Commits, Welcomes' Commits) go out as MLS public messages so Lens can read the group's
//! epoch and its Add and Remove proposals; application messages are always MLS private messages.
//!
//! The whole state, private keys included, is [`Device::save`]d to bytes that the app keeps encrypted
//! under the phone's own key store (B68.28), and [`Device::load`]ed from them. Nothing here logs.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::RwLock;

use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_memory_storage::MemoryStorage;
use openmls_rust_crypto::RustCrypto;
use openmls_traits::signatures::Signer as _;
use openmls_traits::types::{AeadType, HashType};
use openmls_traits::OpenMlsProvider;

pub mod ffi;

/// MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519, RFC 9420 suite 1. Every Talyvor device uses it.
pub const CIPHERSUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;

/// The exporter label a call's media key is derived under (B68 Phase 4).
pub const CALL_KEY_LABEL: &str = "talyvor call";

const STATE_MAGIC: &[u8; 6] = b"TLVMLS";
const STATE_VERSION: u8 = 1;

/// B68.29 — what a device signs to approve another (Lens's ChatDeviceApprovalMessage), before the
/// challenge, a colon and the new device's key in base64url.
const APPROVAL_PREFIX: &[u8] = b"talyvor-chat-device-v1:";
/// B68.32 — what a device signs for its person's code (screen 7), before the handle, a colon and the
/// fingerprint of the person's device keys in base64url.
const CODE_PREFIX: &[u8] = b"talyvor-chat-code-v1:";
/// B50.74 — what a device signs to open a session with Lens (Lens B50.73's ChatDeviceSessionMessage),
/// before the challenge, a colon and the device's own id.
const SESSION_PREFIX: &[u8] = b"talyvor-chat-device-session-v1:";
/// B68.59 — what a device signs to link a computer (Lens B68.55's ChatWebLinkMessage), before the
/// pairing id, a colon and the computer's key in base64url.
const WEB_LINK_PREFIX: &[u8] = b"talyvor-chat-web-link-v1:";
/// B68.59 — what a device signs to sign its person in to a site (Lens B68.58's SignInApprovalMessage),
/// before the request id, the site id and the address the browser goes back to, between colons.
const SIGN_IN_PREFIX: &[u8] = b"talyvor-sign-in-v1:";
const BACKUP_MAGIC: &[u8; 6] = b"TLVBAK";
const BACKUP_VERSION: u8 = 1;
const BACKUP_INFO: &[u8] = b"talyvor-chat-backup-v1";
/// Where the backup secret is kept in the device's state; OpenMLS's own keys never start with it.
const BACKUP_SECRET_KEY: &[u8] = b"talyvor/backup-secret";
/// A recovery code carries 160 bits; nothing shorter than 16 bytes seals a backup.
const BACKUP_SECRET_MIN: usize = 16;

/// Why an operation was refused. It never carries key material, plaintext or a member's identity,
/// so the app may report it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("the bytes are not the MLS message this call expects")]
    Malformed,
    #[error("this device is not in that group")]
    UnknownGroup,
    #[error("that member is not in the group")]
    UnknownMember,
    #[error("this device is no longer a member of the group")]
    NotAMember,
    #[error("the message was refused: {0}")]
    Refused(&'static str),
    #[error("the saved state is not a Talyvor MLS state")]
    BadState,
    #[error("MLS failed: {0}")]
    Mls(&'static str),
    #[error("this phone has no chat device yet")]
    NoDevice,
    #[error("the call's arguments are not what it takes")]
    BadCall,
}

pub type Result<T> = std::result::Result<T, Error>;

/// What a received message did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Received {
    /// A chat message: who sent it and what it says.
    Application { sender: Vec<u8>, plaintext: Vec<u8> },
    /// A Commit was merged: the group is now at `epoch`. `removed_me` means this device is out.
    Commit {
        sender: Option<Vec<u8>>,
        added: Vec<Vec<u8>>,
        removed: Vec<Vec<u8>>,
        removed_me: bool,
        epoch: u64,
    },
    /// This device's own Commit came back from Lens and was merged: the group is now at `epoch`.
    OwnCommit { epoch: u64 },
    /// This device's own chat message came back from Lens; the app already has it.
    Own,
    /// B68.86 — a member asked to leave: their device's Remove of itself, kept pending until this device's next
    /// Commit, which [`Device::commit_leaves`] makes at once (or another member's Commit takes it first).
    Leaving { sender: Vec<u8> },
}

/// What a membership change sends: the Commit for the group and, when someone joined, their Welcome.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outgoing {
    pub commit: Vec<u8>,
    pub welcome: Option<Vec<u8>>,
}

/// OpenMLS's RustCrypto provider over a storage this crate can save and load.
#[derive(Default)]
struct Provider {
    crypto: RustCrypto,
    storage: MemoryStorage,
}

impl OpenMlsProvider for Provider {
    type CryptoProvider = RustCrypto;
    type RandProvider = RustCrypto;
    type StorageProvider = MemoryStorage;

    fn storage(&self) -> &MemoryStorage {
        &self.storage
    }
    fn crypto(&self) -> &RustCrypto {
        &self.crypto
    }
    fn rand(&self) -> &RustCrypto {
        &self.crypto
    }
}

/// One phone's MLS identity and every group it is in.
pub struct Device {
    provider: Provider,
    signer: SignatureKeyPair,
    credential: CredentialWithKey,
    /// Device id to signature key, as Lens registered them (B68.21). MLS's basic credentials are
    /// only claims: no device joins a group this device is in unless its pair is here.
    known: BTreeMap<Vec<u8>, Vec<u8>>,
}

impl Device {
    /// A new device with a fresh Ed25519 signature key. `identity` is the device id Lens gave it.
    pub fn create(identity: &[u8]) -> Result<Self> {
        let provider = Provider::default();
        let signer = SignatureKeyPair::new(CIPHERSUITE.signature_algorithm())
            .map_err(|_| Error::Mls("signature key"))?;
        signer
            .store(provider.storage())
            .map_err(|_| Error::Mls("storage"))?;
        let known = BTreeMap::from([(identity.to_vec(), signer.to_public_vec())]);
        Ok(Self::with(provider, signer, identity, known))
    }

    fn with(
        provider: Provider,
        signer: SignatureKeyPair,
        identity: &[u8],
        known: BTreeMap<Vec<u8>, Vec<u8>>,
    ) -> Self {
        let credential = CredentialWithKey {
            credential: BasicCredential::new(identity.to_vec()).into(),
            signature_key: signer.public().into(),
        };
        Self {
            provider,
            signer,
            credential,
            known,
        }
    }

    /// Records a device Lens vouches for: its id and the signature key it registered.
    pub fn trust_device(&mut self, identity: &[u8], signature_public_key: &[u8]) {
        self.known
            .insert(identity.to_vec(), signature_public_key.to_vec());
    }

    /// Records a device from Lens's directory by its credential, as serialised, and the signature key
    /// it registered (B68.28). Answers the identity the credential names. An identity this device
    /// already trusts (its own included) keeps its key: another key claiming it is refused, so a
    /// later directory entry can't take over a device; a key that really changed is forgotten first.
    pub fn trust_credential(
        &mut self,
        credential: &[u8],
        signature_public_key: &[u8],
    ) -> Result<Vec<u8>> {
        let credential =
            Credential::tls_deserialize_exact(credential).map_err(|_| Error::Malformed)?;
        if credential.credential_type() != CredentialType::Basic {
            return Err(Error::Refused("not a basic credential"));
        }
        let identity = identity_of(&credential);
        match self.known.get(&identity) {
            Some(key) if key.as_slice() != signature_public_key => {
                return Err(Error::Refused("that identity is another device's"))
            }
            _ => {}
        }
        self.trust_device(&identity, signature_public_key);
        Ok(identity)
    }

    /// Forgets a device Lens says was removed; it can't be added to a group again.
    pub fn forget_device(&mut self, identity: &[u8]) {
        if identity != self.identity() {
            self.known.remove(identity);
        }
    }

    /// The device id this device signs as.
    pub fn identity(&self) -> Vec<u8> {
        self.credential.credential.serialized_content().to_vec()
    }

    /// The Ed25519 public key Lens registers for this device (B68.21).
    pub fn signature_public_key(&self) -> Vec<u8> {
        self.signer.to_public_vec()
    }

    /// This device's basic credential, as serialised: what Lens registers beside its key (B68.21).
    pub fn credential(&self) -> Result<Vec<u8>> {
        self.credential
            .credential
            .tls_serialize_detached()
            .map_err(|_| Error::Mls("encode"))
    }

    /// `count` one-time key packages, each an MLS message ready to upload to Lens.
    pub fn key_packages(&self, count: usize) -> Result<Vec<Vec<u8>>> {
        (0..count)
            .map(|_| self.key_package(false))
            .collect::<Result<Vec<_>>>()
    }

    /// A last-resort key package, used again when the one-time ones run out.
    pub fn last_resort_key_package(&self) -> Result<Vec<u8>> {
        self.key_package(true)
    }

    fn key_package(&self, last_resort: bool) -> Result<Vec<u8>> {
        let mut builder = KeyPackage::builder();
        if last_resort {
            builder = builder.mark_as_last_resort();
        }
        let bundle = builder
            .build(
                CIPHERSUITE,
                &self.provider,
                &self.signer,
                self.credential.clone(),
            )
            .map_err(|_| Error::Mls("key package"))?;
        serialize(MlsMessageOut::from(bundle.key_package().clone()))
    }

    /// A new group with this device as its only member. Returns the group id.
    pub fn create_group(&mut self) -> Result<Vec<u8>> {
        let config = MlsGroupCreateConfig::builder()
            .ciphersuite(CIPHERSUITE)
            .wire_format_policy(MIXED_PLAINTEXT_WIRE_FORMAT_POLICY)
            .use_ratchet_tree_extension(true)
            .build();
        let group = MlsGroup::new(
            &self.provider,
            &self.signer,
            &config,
            self.credential.clone(),
        )
        .map_err(|_| Error::Mls("create group"))?;
        Ok(group.group_id().as_slice().to_vec())
    }

    /// Adds the devices whose key packages are given. The Commit stays pending until the app calls
    /// [`Device::merge_pending_commit`] (Lens took it) or [`Device::discard_pending_commit`] (Lens
    /// answered 409: someone else's Commit won the epoch).
    pub fn add_members(&mut self, group_id: &[u8], key_packages: &[Vec<u8>]) -> Result<Outgoing> {
        let mut group = self.group(group_id)?;
        let key_packages = key_packages
            .iter()
            .map(|bytes| {
                let message = MlsMessageIn::tls_deserialize_exact(bytes.as_slice())
                    .map_err(|_| Error::Malformed)?;
                let MlsMessageBodyIn::KeyPackage(kp) = message.extract() else {
                    return Err(Error::Malformed);
                };
                kp.validate(self.provider.crypto(), ProtocolVersion::Mls10)
                    .map_err(|_| Error::Refused("key package"))
            })
            .collect::<Result<Vec<_>>>()?;
        let mut in_group: HashSet<_> = group
            .members()
            .map(|m| identity_of(&m.credential))
            .collect();
        for kp in &key_packages {
            self.check_new_leaf(kp.leaf_node(), &mut in_group)?;
        }
        let (commit, welcome, _) = group
            .add_members(&self.provider, &self.signer, &key_packages)
            .map_err(|_| Error::Mls("add members"))?;
        Ok(Outgoing {
            commit: serialize(commit)?,
            welcome: Some(serialize(welcome)?),
        })
    }

    /// Removes the members with these identities. Pending like [`Device::add_members`].
    pub fn remove_members(&mut self, group_id: &[u8], identities: &[Vec<u8>]) -> Result<Outgoing> {
        let mut group = self.group(group_id)?;
        let leaves = identities
            .iter()
            .map(|identity| {
                group
                    .members()
                    .find(|m| m.credential.serialized_content() == identity.as_slice())
                    .map(|m| m.index)
                    .ok_or(Error::UnknownMember)
            })
            .collect::<Result<Vec<_>>>()?;
        let (commit, welcome, _) = group
            .remove_members(&self.provider, &self.signer, &leaves)
            .map_err(|_| Error::Mls("remove members"))?;
        Ok(Outgoing {
            commit: serialize(commit)?,
            welcome: welcome.map(serialize).transpose()?,
        })
    }

    /// Lens accepted this device's pending Commit: move the group to the next epoch.
    pub fn merge_pending_commit(&mut self, group_id: &[u8]) -> Result<u64> {
        let mut group = self.group(group_id)?;
        group
            .merge_pending_commit(&self.provider)
            .map_err(|_| Error::Mls("merge commit"))?;
        Ok(group.epoch().as_u64())
    }

    /// Lens refused this device's pending Commit (409): drop it, then process the winning Commit and retry.
    pub fn discard_pending_commit(&mut self, group_id: &[u8]) -> Result<()> {
        let mut group = self.group(group_id)?;
        group
            .clear_pending_commit(self.provider.storage())
            .map_err(|_| Error::Mls("discard commit"))
    }

    /// B68.86 — this device leaves the group: its Remove of its own leaf, an MLS public message for Lens, which any
    /// other member commits. The app then [`Device::forget_group`]s it.
    pub fn leave(&mut self, group_id: &[u8]) -> Result<Vec<u8>> {
        let mut group = self.active_group(group_id)?;
        let proposal = group
            .leave_group(&self.provider, &self.signer)
            .map_err(|_| Error::Mls("leave"))?;
        serialize(proposal)
    }

    /// B68.86 — forgets the group: its keys, its epochs and what waits in it. Nothing sent to it after opens here.
    pub fn forget_group(&mut self, group_id: &[u8]) -> Result<()> {
        let mut group = self.group(group_id)?;
        group
            .delete(self.provider.storage())
            .map_err(|_| Error::Mls("storage"))
    }

    /// B68.86 — commits the members' asks to leave this device received ([`Received::Leaving`]), and nothing else:
    /// they are the only proposals it ever keeps. Pending like [`Device::add_members`]; after a 409 the other
    /// member's Commit, once received, has taken them.
    pub fn commit_leaves(&mut self, group_id: &[u8]) -> Result<Outgoing> {
        let mut group = self.active_group(group_id)?;
        if !group.has_pending_proposals() {
            return Err(Error::Refused("nobody asked to leave"));
        }
        let (commit, welcome, _) = group
            .commit_to_pending_proposals(&self.provider, &self.signer)
            .map_err(|_| Error::Mls("commit"))?;
        Ok(Outgoing {
            commit: serialize(commit)?,
            welcome: welcome.map(serialize).transpose()?,
        })
    }

    /// Joins the group a Welcome invites this device to. Returns the group id.
    pub fn join(&mut self, welcome: &[u8]) -> Result<Vec<u8>> {
        let message = MlsMessageIn::tls_deserialize_exact(welcome).map_err(|_| Error::Malformed)?;
        let MlsMessageBodyIn::Welcome(welcome) = message.extract() else {
            return Err(Error::Malformed);
        };
        let config = MlsGroupJoinConfig::builder()
            .wire_format_policy(MIXED_PLAINTEXT_WIRE_FORMAT_POLICY)
            .use_ratchet_tree_extension(true)
            .build();
        let staged = StagedWelcome::new_from_welcome(&self.provider, &config, welcome, None)
            .map_err(|_| Error::Refused("welcome"))?;
        let mut in_group = HashSet::new();
        for member in staged.members() {
            self.check_known(&member.credential, &member.signature_key)?;
            if !in_group.insert(identity_of(&member.credential)) {
                return Err(Error::Refused("already a member"));
            }
        }
        let group = staged
            .into_group(&self.provider)
            .map_err(|_| Error::Refused("welcome"))?;
        Ok(group.group_id().as_slice().to_vec())
    }

    /// Encrypts a chat message for everyone in the group's current epoch.
    pub fn encrypt(&mut self, group_id: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
        let mut group = self.active_group(group_id)?;
        let message = group
            .create_message(&self.provider, &self.signer, plaintext)
            .map_err(|_| Error::Mls("encrypt"))?;
        serialize(message)
    }

    /// Processes one message from Lens: decrypts a chat message, or verifies and merges a Commit.
    /// A replayed, tampered, out-of-epoch or foreign message is refused and changes nothing.
    pub fn receive(&mut self, message: &[u8]) -> Result<Received> {
        let message = MlsMessageIn::tls_deserialize_exact(message).map_err(|_| Error::Malformed)?;
        let message = message
            .try_into_protocol_message()
            .map_err(|_| Error::Malformed)?;
        let mut group = self.active_group(message.group_id().as_slice())?;
        let processed = group
            .process_message(&self.provider, message)
            .map_err(|_| Error::Refused("could not verify or decrypt"))?;
        let sender = identity_of(processed.credential());
        match processed.into_content() {
            ProcessedMessageContent::OwnPrivateMessage => Ok(Received::Own),
            ProcessedMessageContent::OwnPendingCommit => {
                group
                    .merge_pending_commit(&self.provider)
                    .map_err(|_| Error::Mls("merge commit"))?;
                Ok(Received::OwnCommit {
                    epoch: group.epoch().as_u64(),
                })
            }
            ProcessedMessageContent::ApplicationMessage(app) => Ok(Received::Application {
                sender,
                plaintext: app.into_bytes(),
            }),
            ProcessedMessageContent::StagedCommitMessage(staged) => {
                self.check_commit(&group, &staged, &sender)?;
                let added = staged
                    .add_proposals()
                    .map(|p| identity_of(p.add_proposal().key_package().leaf_node().credential()))
                    .collect();
                let removed = staged
                    .remove_proposals()
                    .filter_map(|p| group.member(p.remove_proposal().removed()))
                    .map(identity_of)
                    .collect();
                let removed_me = staged.self_removed();
                group
                    .merge_staged_commit(&self.provider, *staged)
                    .map_err(|_| Error::Mls("merge commit"))?;
                Ok(Received::Commit {
                    sender: Some(sender),
                    added,
                    removed,
                    removed_me,
                    epoch: group.epoch().as_u64(),
                })
            }
            // Every change comes as a Commit carrying its own proposals. One sent on its own would wait
            // in the queue and ride along in this device's next Commit unseen, so it is never kept, with one
            // exception (B68.86): a member's Remove of its own leaf, which is how a member leaves. It is kept
            // until the next Commit and the app is told, so it commits it.
            ProcessedMessageContent::ProposalMessage(queued) => {
                let leaving = match (queued.sender(), queued.proposal()) {
                    (Sender::Member(index), Proposal::Remove(remove)) => {
                        remove.removed() == *index && *index != group.own_leaf_index()
                    }
                    _ => false,
                };
                if !leaving {
                    return Err(Error::Refused("standalone proposals are not used"));
                }
                group
                    .store_pending_proposal(self.provider.storage(), *queued)
                    .map_err(|_| Error::Mls("storage"))?;
                Ok(Received::Leaving { sender })
            }
            ProcessedMessageContent::ExternalJoinProposalMessage(_) => {
                Err(Error::Refused("standalone proposals are not used"))
            }
        }
    }

    /// A secret of `length` bytes from the group's current epoch, for media and call keys. Every
    /// member derives the same one; nobody outside the epoch can.
    pub fn export_secret(
        &self,
        group_id: &[u8],
        label: &str,
        context: &[u8],
        length: usize,
    ) -> Result<Vec<u8>> {
        self.active_group(group_id)?
            .export_secret(self.provider.crypto(), label, context, length)
            .map_err(|_| Error::Mls("export secret"))
    }

    /// The identities of the group's members, this device included.
    pub fn members(&self, group_id: &[u8]) -> Result<Vec<Vec<u8>>> {
        Ok(self
            .group(group_id)?
            .members()
            .map(|m| identity_of(&m.credential))
            .collect())
    }

    /// The group's current epoch.
    pub fn epoch(&self, group_id: &[u8]) -> Result<u64> {
        Ok(self.group(group_id)?.epoch().as_u64())
    }

    /// Whether this device is still a member of the group.
    pub fn is_member(&self, group_id: &[u8]) -> Result<bool> {
        Ok(self.group(group_id)?.is_active())
    }

    /// B68.29 — this device's approval of a new device of the same person: its signature, by this
    /// device's key, over Lens's challenge and the new device's Ed25519 key, as Lens checks it (B68.21,
    /// ChatDeviceApprovalMessage). It signs nothing else: the challenge must be base64url and the key
    /// 32 bytes, another device's, so the message can only ever be an approval of that one key.
    pub fn approve_device(&self, challenge: &[u8], new_signature_key: &[u8]) -> Result<Vec<u8>> {
        let base64url = |c: &u8| c.is_ascii_alphanumeric() || *c == b'-' || *c == b'_';
        if challenge.is_empty() || challenge.len() > 256 || !challenge.iter().all(base64url) {
            return Err(Error::BadCall);
        }
        if new_signature_key.len() != 32 || new_signature_key == self.signer.public() {
            return Err(Error::BadCall);
        }
        let mut message = APPROVAL_PREFIX.to_vec();
        message.extend_from_slice(challenge);
        message.push(b':');
        message.extend_from_slice(encode_base64url(new_signature_key).as_bytes());
        self.signer
            .sign(&message)
            .map_err(|_| Error::Mls("signature"))
    }

    /// B68.32 — this device's signature over its person's code: their handle and the fingerprint of
    /// their devices' keys as Lens lists them. It signs nothing else: a handle is 1 to 30 letters,
    /// digits, dots or underscores and a fingerprint 32 bytes, so the message is only ever a code.
    pub fn sign_code(&self, handle: &[u8], fingerprint: &[u8]) -> Result<Vec<u8>> {
        self.signer
            .sign(&code_message(handle, fingerprint)?)
            .map_err(|_| Error::Mls("signature"))
    }

    /// B50.74 — this device's signature opening a session with Lens as device_id over Lens's
    /// challenge (Lens B50.73); every call naming the device carries the session's token. Both are
    /// base64url letters, at most 256, so the message is only ever a session.
    pub fn sign_session(&self, challenge: &[u8], device_id: &[u8]) -> Result<Vec<u8>> {
        let base64url = |c: &u8| c.is_ascii_alphanumeric() || *c == b'-' || *c == b'_';
        let fits = |b: &[u8]| !b.is_empty() && b.len() <= 256 && b.iter().all(base64url);
        if !fits(challenge) || !fits(device_id) {
            return Err(Error::BadCall);
        }
        let mut message = SESSION_PREFIX.to_vec();
        message.extend_from_slice(challenge);
        message.push(b':');
        message.extend_from_slice(device_id);
        self.signer
            .sign(&message)
            .map_err(|_| Error::Mls("signature"))
    }

    /// B68.59 — this device's yes to linking a computer: its signature over the pairing id and the
    /// computer's Ed25519 key from the computer's code, as Lens checks it (B68.55). The id must be
    /// base64url letters and the key 32 bytes, another device's, so the message only ever links that key.
    pub fn link_web(&self, pairing_id: &[u8], web_signature_key: &[u8]) -> Result<Vec<u8>> {
        if !lens_id(pairing_id)
            || web_signature_key.len() != 32
            || web_signature_key == self.signer.public()
        {
            return Err(Error::BadCall);
        }
        let mut message = WEB_LINK_PREFIX.to_vec();
        message.extend_from_slice(pairing_id);
        message.push(b':');
        message.extend_from_slice(encode_base64url(web_signature_key).as_bytes());
        self.signer
            .sign(&message)
            .map_err(|_| Error::Mls("signature"))
    }

    /// B68.59 — this device's yes to signing its person in to a site: its signature over the request,
    /// the site and the address the browser goes back to, as Lens checks it (B68.58). Both ids are
    /// base64url letters and the address an http or https one of visible letters, at most 2048, so the
    /// message is only ever a sign-in.
    pub fn sign_in(
        &self,
        request_id: &[u8],
        site_id: &[u8],
        redirect_uri: &[u8],
    ) -> Result<Vec<u8>> {
        let visible = |c: &u8| (0x21..=0x7e).contains(c);
        let web = [&b"https://"[..], b"http://"]
            .iter()
            .any(|s| redirect_uri.starts_with(s) && redirect_uri.len() > s.len());
        if !lens_id(request_id)
            || !lens_id(site_id)
            || !web
            || redirect_uri.len() > 2048
            || !redirect_uri.iter().all(visible)
        {
            return Err(Error::BadCall);
        }
        let mut message = SIGN_IN_PREFIX.to_vec();
        for part in [request_id, b":", site_id, b":", redirect_uri] {
            message.extend_from_slice(part);
        }
        self.signer
            .sign(&message)
            .map_err(|_| Error::Mls("signature"))
    }

    /// B68.29 — the secret this device's backups are sealed under: the bytes of the person's recovery
    /// code (or, later, a passkey's PRF output). Kept in the device's state, so it stays under the
    /// phone's key store with the keys.
    pub fn set_backup_secret(&mut self, secret: &[u8]) -> Result<()> {
        if secret.len() < BACKUP_SECRET_MIN {
            return Err(Error::BadCall);
        }
        self.provider
            .storage
            .values
            .write()
            .expect("storage lock")
            .insert(BACKUP_SECRET_KEY.to_vec(), secret.to_vec());
        Ok(())
    }

    fn backup_secret(&self) -> Option<Vec<u8>> {
        let values = self.provider.storage.values.read().expect("storage lock");
        values.get(BACKUP_SECRET_KEY).cloned()
    }

    /// B68.29 — `history` sealed under the backup secret, for Lens to keep without opening it (B68.25):
    /// a fresh salt and nonce, a key from HKDF-SHA256 over the secret, then AES-256-GCM. The device's
    /// own keys are never in it: a phone that restores keeps the keys the person approved it with.
    pub fn seal_backup(&self, history: &[u8]) -> Result<Vec<u8>> {
        let secret = self
            .backup_secret()
            .ok_or(Error::Refused("no recovery code on this device"))?;
        let rand = self.provider.rand();
        let salt = rand.random_vec(16).map_err(|_| Error::Mls("random"))?;
        let nonce = rand.random_vec(12).map_err(|_| Error::Mls("random"))?;
        let mut out = BACKUP_MAGIC.to_vec();
        out.push(BACKUP_VERSION);
        out.extend_from_slice(&salt);
        let key = backup_key(self.provider.crypto(), &salt, &secret)?;
        let sealed = self
            .provider
            .crypto()
            .aead_encrypt(AeadType::Aes256Gcm, &key, history, &nonce, &out)
            .map_err(|_| Error::Mls("seal"))?;
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&sealed);
        Ok(out)
    }

    /// B68.29 — the history in a backup [`Device::seal_backup`] made under `secret`. A wrong secret, or
    /// bytes changed or cut short, open nothing and change nothing. Once it opens, `secret` becomes
    /// this device's backup secret, so it backs up under the same recovery code from then on.
    pub fn open_backup(&mut self, secret: &[u8], sealed: &[u8]) -> Result<Vec<u8>> {
        const HEADER: usize = 6 + 1 + 16;
        if sealed.len() < HEADER + 12 + 16
            || &sealed[..6] != BACKUP_MAGIC
            || sealed[6] != BACKUP_VERSION
        {
            return Err(Error::Refused("not a backup"));
        }
        let (header, rest) = sealed.split_at(HEADER);
        let (nonce, ciphertext) = rest.split_at(12);
        let key = backup_key(self.provider.crypto(), &header[7..], secret)?;
        let history = self
            .provider
            .crypto()
            .aead_decrypt(AeadType::Aes256Gcm, &key, ciphertext, nonce, header)
            .map_err(|_| Error::Refused("the backup did not open"))?;
        self.set_backup_secret(secret)?;
        Ok(history)
    }

    /// Every key and every group's state, as bytes for the app to keep under the phone's key store.
    /// They hold private keys: never log them and never keep them unencrypted.
    pub fn save(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(STATE_MAGIC);
        out.push(STATE_VERSION);
        put(&mut out, &self.identity());
        put(&mut out, self.signer.public());
        out.extend_from_slice(&(self.known.len() as u64).to_be_bytes());
        for (identity, key) in &self.known {
            put(&mut out, identity);
            put(&mut out, key);
        }
        let values = self.provider.storage.values.read().expect("storage lock");
        let mut entries: Vec<_> = values.iter().collect();
        entries.sort();
        out.extend_from_slice(&(entries.len() as u64).to_be_bytes());
        for (key, value) in entries {
            put(&mut out, key);
            put(&mut out, value);
        }
        out
    }

    /// The device [`Device::save`] wrote.
    pub fn load(state: &[u8]) -> Result<Self> {
        let mut reader = Reader(state);
        if reader.take(STATE_MAGIC.len())? != STATE_MAGIC || reader.take(1)? != [STATE_VERSION] {
            return Err(Error::BadState);
        }
        let identity = reader.bytes()?.to_vec();
        let public_key = reader.bytes()?.to_vec();
        let mut known = BTreeMap::new();
        for _ in 0..reader.count()? {
            let identity = reader.bytes()?.to_vec();
            known.insert(identity, reader.bytes()?.to_vec());
        }
        let mut values = HashMap::new();
        for _ in 0..reader.count()? {
            let key = reader.bytes()?.to_vec();
            let value = reader.bytes()?.to_vec();
            values.insert(key, value);
        }
        if !reader.0.is_empty() {
            return Err(Error::BadState);
        }
        let provider = Provider {
            crypto: RustCrypto::default(),
            storage: MemoryStorage {
                values: RwLock::new(values),
            },
        };
        let signer = SignatureKeyPair::read(
            provider.storage(),
            &public_key,
            CIPHERSUITE.signature_algorithm(),
        )
        .ok_or(Error::BadState)?;
        Ok(Self::with(provider, signer, &identity, known))
    }

    /// The credential is a basic one naming a device Lens vouched for, with the key it registered.
    fn check_known(&self, credential: &Credential, signature_key: &[u8]) -> Result<()> {
        let known = credential.credential_type() == CredentialType::Basic
            && self
                .known
                .get(credential.serialized_content())
                .map(Vec::as_slice)
                == Some(signature_key);
        if known {
            Ok(())
        } else {
            Err(Error::Refused("unknown device"))
        }
    }

    /// A joining device is known and not in the group already.
    fn check_new_leaf(&self, leaf: &LeafNode, in_group: &mut HashSet<Vec<u8>>) -> Result<()> {
        self.check_known(leaf.credential(), leaf.signature_key().as_slice())?;
        if !in_group.insert(identity_of(leaf.credential())) {
            return Err(Error::Refused("already a member"));
        }
        Ok(())
    }

    /// Before a Commit is merged: whoever it adds is known and new, a member who updates their leaf
    /// stays the device they were, and it carries nothing but adds, removes and updates.
    fn check_commit(&self, group: &MlsGroup, staged: &StagedCommit, sender: &[u8]) -> Result<()> {
        let removed: HashSet<_> = staged
            .remove_proposals()
            .map(|p| p.remove_proposal().removed())
            .collect();
        let mut in_group: HashSet<_> = group
            .members()
            .filter(|m| !removed.contains(&m.index))
            .map(|m| identity_of(&m.credential))
            .collect();
        let same_device = |leaf: &LeafNode, was: Option<&Credential>| {
            self.check_known(leaf.credential(), leaf.signature_key().as_slice())?;
            match was {
                Some(was) if was == leaf.credential() => Ok(()),
                _ => Err(Error::Refused("a member changed device")),
            }
        };
        for queued in staged.queued_proposals() {
            match queued.proposal() {
                Proposal::Add(add) => {
                    self.check_new_leaf(add.key_package().leaf_node(), &mut in_group)?
                }
                Proposal::Update(update) => {
                    let was = match queued.sender() {
                        Sender::Member(index) => group.member(*index),
                        _ => None,
                    };
                    same_device(update.leaf_node(), was)?
                }
                Proposal::Remove(_) => {}
                _ => return Err(Error::Refused("proposal type not used")),
            }
        }
        if let Some(leaf) = staged.update_path_leaf_node() {
            let was = group
                .members()
                .map(|m| m.credential)
                .find(|c| c.serialized_content() == sender);
            same_device(leaf, was.as_ref())?;
        }
        Ok(())
    }

    fn group(&self, group_id: &[u8]) -> Result<MlsGroup> {
        MlsGroup::load(self.provider.storage(), &GroupId::from_slice(group_id))
            .map_err(|_| Error::Mls("storage"))?
            .ok_or(Error::UnknownGroup)
    }

    fn active_group(&self, group_id: &[u8]) -> Result<MlsGroup> {
        let group = self.group(group_id)?;
        if !group.is_active() {
            return Err(Error::NotAMember);
        }
        Ok(group)
    }
}

/// The backup's key: HKDF-SHA256 over the person's secret, under the backup's own salt.
fn backup_key(crypto: &RustCrypto, salt: &[u8], secret: &[u8]) -> Result<Vec<u8>> {
    if secret.len() < BACKUP_SECRET_MIN {
        return Err(Error::BadCall);
    }
    let prk = crypto
        .hkdf_extract(HashType::Sha2_256, salt, secret)
        .map_err(|_| Error::Mls("key"))?;
    let key = crypto
        .hkdf_expand(HashType::Sha2_256, prk.as_slice(), BACKUP_INFO, 32)
        .map_err(|_| Error::Mls("key"))?;
    Ok(key.as_slice().to_vec())
}

/// Base64url without padding, as Lens writes a key into an approval.
/// B68.32 — whether signature is the device with the Ed25519 key signature_key's over the code of
/// handle and fingerprint. Needs no device of its own.
pub fn verify_code(
    signature_key: &[u8],
    handle: &[u8],
    fingerprint: &[u8],
    signature: &[u8],
) -> bool {
    use openmls_traits::crypto::OpenMlsCrypto as _;
    let Ok(message) = code_message(handle, fingerprint) else {
        return false;
    };
    signature_key.len() == 32
        && RustCrypto::default()
            .verify_signature(
                openmls_traits::types::SignatureScheme::ED25519,
                &message,
                signature_key,
                signature,
            )
            .is_ok()
}

fn code_message(handle: &[u8], fingerprint: &[u8]) -> Result<Vec<u8>> {
    let allowed = |c: &u8| c.is_ascii_alphanumeric() || *c == b'.' || *c == b'_';
    if handle.is_empty()
        || handle.len() > 30
        || !handle.iter().all(allowed)
        || fingerprint.len() != 32
    {
        return Err(Error::BadCall);
    }
    let mut message = CODE_PREFIX.to_vec();
    message.extend_from_slice(handle);
    message.push(b':');
    message.extend_from_slice(encode_base64url(fingerprint).as_bytes());
    Ok(message)
}

/// An id Lens hands out: 1 to 256 base64url letters, so no colon can move a message's parts.
fn lens_id(id: &[u8]) -> bool {
    let base64url = |c: &u8| c.is_ascii_alphanumeric() || *c == b'-' || *c == b'_';
    !id.is_empty() && id.len() <= 256 && id.iter().all(base64url)
}

fn encode_base64url(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | u32::from(*b) << (16 - 8 * i));
        for i in 0..=chunk.len() {
            out.push(char::from(ALPHABET[(n >> (18 - 6 * i) & 63) as usize]));
        }
    }
    out
}

fn identity_of(credential: &Credential) -> Vec<u8> {
    credential.serialized_content().to_vec()
}

fn serialize(message: MlsMessageOut) -> Result<Vec<u8>> {
    message
        .tls_serialize_detached()
        .map_err(|_| Error::Mls("encode"))
}

fn put(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&(bytes.len() as u64).to_be_bytes());
    out.extend_from_slice(bytes);
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        if self.0.len() < n {
            return Err(Error::BadState);
        }
        let (head, tail) = self.0.split_at(n);
        self.0 = tail;
        Ok(head)
    }

    fn count(&mut self) -> Result<u64> {
        Ok(u64::from_be_bytes(
            self.take(8)?.try_into().expect("8 bytes"),
        ))
    }

    fn bytes(&mut self) -> Result<&'a [u8]> {
        let len = usize::try_from(self.count()?).map_err(|_| Error::BadState)?;
        self.take(len)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trio() -> (Device, Device, Device, Vec<u8>) {
        let mut devices: Vec<Device> = ["alice-phone", "bob-phone", "carol-phone"]
            .iter()
            .map(|n| Device::create(n.as_bytes()).unwrap())
            .collect();
        let keys: Vec<_> = devices
            .iter()
            .map(|d| (d.identity(), d.signature_public_key()))
            .collect();
        for d in devices.iter_mut() {
            for (identity, key) in &keys {
                d.trust_device(identity, key);
            }
        }
        let mut carol = devices.pop().unwrap();
        let mut bob = devices.pop().unwrap();
        let mut alice = devices.pop().unwrap();
        let group_id = alice.create_group().unwrap();
        let kps = [
            bob.key_packages(1).unwrap().remove(0),
            carol.key_packages(1).unwrap().remove(0),
        ];
        let out = alice.add_members(&group_id, &kps).unwrap();
        alice.merge_pending_commit(&group_id).unwrap();
        bob.join(out.welcome.as_ref().unwrap()).unwrap();
        carol.join(out.welcome.as_ref().unwrap()).unwrap();
        (alice, bob, carol, group_id)
    }

    /// B68.86 — the one standalone proposal a device keeps is a member's Remove of itself: Bob's Remove of Carol, his
    /// Update and his Add are refused as before, keep nothing, and leave nothing for a Commit to take along.
    #[test]
    fn a_standalone_proposal_other_than_a_members_own_remove_is_refused() {
        let (mut alice, bob, _carol, group_id) = trio();
        let mut bobs = bob.group(&group_id).unwrap();
        let carols_leaf = bobs
            .members()
            .find(|m| m.credential.serialized_content() == b"carol-phone")
            .unwrap()
            .index;
        let (remove_carol, _) = bobs
            .propose_remove_member(&bob.provider, &bob.signer, carols_leaf)
            .unwrap();
        let (update, _) = bobs
            .propose_self_update(&bob.provider, &bob.signer, LeafNodeParameters::default())
            .unwrap();
        let mut dave = Device::create(b"dave-phone").unwrap();
        dave.trust_device(&alice.identity(), &alice.signature_public_key());
        let kp = MlsMessageIn::tls_deserialize_exact(dave.key_packages(1).unwrap()[0].as_slice())
            .unwrap();
        let MlsMessageBodyIn::KeyPackage(kp) = kp.extract() else {
            panic!("not a key package")
        };
        let kp = kp
            .validate(bob.provider.crypto(), ProtocolVersion::Mls10)
            .unwrap();
        let (add, _) = bobs
            .propose_add_member(&bob.provider, &bob.signer, &kp)
            .unwrap();

        for proposal in [remove_carol, update, add] {
            assert_eq!(
                alice.receive(&serialize(proposal).unwrap()),
                Err(Error::Refused("standalone proposals are not used"))
            );
        }
        assert_eq!(
            alice.commit_leaves(&group_id).err(),
            Some(Error::Refused("nobody asked to leave"))
        );
        // Alice's next Commit carries only what she asked for: Bob goes, Carol stays.
        alice
            .remove_members(&group_id, &[b"bob-phone".to_vec()])
            .unwrap();
        alice.merge_pending_commit(&group_id).unwrap();
        assert_eq!(
            alice.members(&group_id).unwrap(),
            vec![b"alice-phone".to_vec(), b"carol-phone".to_vec()]
        );
    }
}
