#!/usr/bin/env python3
"""Add the bounded sabotage and kill envelopes to the accepted H2HC relay recipe."""
from pathlib import Path
import sys


def edit(path, old, new):
    contents = path.read_text()
    if contents.count(old) != 1:
        raise RuntimeError(f"Unexpected pinned gateway source in {path}: {old}")
    path.write_text(contents.replace(old, new))


root = Path(sys.argv[1])
edit(root / "src/auth/types.rs", "    GameRoleDeliver,",
     "    GameRoleDeliver,\n    /// A seated impostor's opaque intent to the selected host.\n    GameSabotageRequest,\n    /// A seated impostor's opaque kill intent to the selected host.\n    GameKillRequest,")
role = root / "src/routes/private_role.rs"
edit(role, "    Delivery,\n}", "    Delivery,\n    Sabotage,\n    Kill,\n}")
edit(role, "            Self::Delivery => Capability::GameRoleDeliver,",
     "            Self::Delivery => Capability::GameRoleDeliver,\n            Self::Sabotage => Capability::GameSabotageRequest,\n            Self::Kill => Capability::GameKillRequest,")
edit(role, "Self::Request => 1, Self::Delivery => 2", "Self::Request => 1, Self::Delivery => 2, Self::Sabotage => 3, Self::Kill => 4")
edit(role, "matches!(op, RoleOperation::Request) && self.in_reply_to.is_some()",
     "op != RoleOperation::Delivery && self.in_reply_to.is_some()")
edit(role, "        let dna = DnaHash::try_from(self.dna_hash.as_str()).map_err(|_| \"dna_hash\")?;\n        let sender = AgentPubKey::try_from(self.sender_agent.as_str()).map_err(|_| \"sender_agent\")?;\n        let recipient = AgentPubKey::try_from(self.recipient_agent.as_str()).map_err(|_| \"recipient_agent\")?;\n        let sig",
     """        let dna = DnaHash::try_from(self.dna_hash.as_str()).map_err(|_| "dna_hash")?;
        let sender = AgentPubKey::try_from(self.sender_agent.as_str()).map_err(|_| "sender_agent")?;
        let recipient = AgentPubKey::try_from(self.recipient_agent.as_str()).map_err(|_| "recipient_agent")?;
        let gameplay_length = if op == RoleOperation::Kill { 129 } else { 121 };
        if matches!(op, RoleOperation::Sabotage | RoleOperation::Kill) && (self.expires_at_ms - self.created_at_ms > 10_000
            || self.created_at_ms > now.saturating_add(1000) || sender == recipient || self.seat >= 64
            || b64(&self.ciphertext, gameplay_length, gameplay_length).is_err()) {
            return Err("invalid_gameplay_envelope");
        }
        let sig""")
edit(role, "        RoleOperation::Delivery => super::websocket::ServerMessage::RoleDeliveryV1 {",
     """        RoleOperation::Sabotage => super::websocket::ServerMessage::SabotageRequestV1 {
            envelope, signature, origin_token: token.to_string(), origin_wire: socket.wire.clone(),
        },
        RoleOperation::Kill => super::websocket::ServerMessage::KillRequestV1 {
            envelope, signature, origin_token: token.to_string(), origin_wire: socket.wire.clone(),
        },
        RoleOperation::Delivery => super::websocket::ServerMessage::RoleDeliveryV1 {""")
# In addition to the source capability checks, only an admitted host role
# delivery session can receive an opaque gameplay intent.
edit(role, "        || !origin.has_capability(op.capability())",
     "        || !origin.has_capability(op.capability())\n        || (matches!(op, RoleOperation::Sabotage | RoleOperation::Kill) && !target.has_capability(Capability::GameRoleDeliver))")
ws = root / "src/routes/websocket.rs"
edit(ws, "    /// Restricted host-to-seat ciphertext only.", """    /// A private, signed sabotage intent, routed with no zome/function selector.
    SabotageRequestV1 { envelope: RoleEnvelope, signature: String },
    KillRequestV1 { envelope: RoleEnvelope, signature: String },
    /// Restricted host-to-seat ciphertext only.""")
edit(ws, "    /// Pong response to ping. Includes network peer count.", """    SabotageRequestV1 {
        envelope: RoleEnvelope,
        signature: String,
        #[serde(skip_serializing)]
        origin_token: String,
        #[serde(skip_serializing)]
        origin_wire: WsSender,
    },
    KillRequestV1 {
        envelope: RoleEnvelope,
        signature: String,
        #[serde(skip_serializing)]
        origin_token: String,
        #[serde(skip_serializing)]
        origin_wire: WsSender,
    },
    /// Pong response to ping. Includes network peer count.""")
edit(ws, "                | ServerMessage::RoleDeliveryV1 { envelope, origin_token, origin_wire, .. } => {",
     """                | ServerMessage::RoleDeliveryV1 { envelope, origin_token, origin_wire, .. }
                | ServerMessage::SabotageRequestV1 { envelope, origin_token, origin_wire, .. }
                | ServerMessage::KillRequestV1 { envelope, origin_token, origin_wire, .. } => {""")
edit(ws, "                    } else { RoleOperation::Delivery };",
     """                    } else if matches!(&msg, ServerMessage::SabotageRequestV1 { .. }) {
                        RoleOperation::Sabotage
                    } else if matches!(&msg, ServerMessage::KillRequestV1 { .. }) {
                        RoleOperation::Kill
                    } else { RoleOperation::Delivery };""")
edit(ws, "        ClientMessage::Ping => {", """        message @ (ClientMessage::SabotageRequestV1 { .. } | ClientMessage::KillRequestV1 { .. }) => {
            let (envelope, signature, op) = match message {
                ClientMessage::SabotageRequestV1 { envelope, signature } => (envelope, signature, RoleOperation::Sabotage),
                ClientMessage::KillRequestV1 { envelope, signature } => (envelope, signature, RoleOperation::Kill),
                _ => unreachable!(),
            };
            let result = private_role::queue_role(
                app_state, private_role::RoleSocketContext {
                    agent: state.authenticated_agent.as_ref(),
                    token: state.session_token.as_deref(),
                    wire: sender,
                    registrations: &state.registrations,
                },
                envelope, signature, op,
            ).await;
            Some(match result {
                Ok(message_id) => ServerMessage::RoleQueuedV1 { message_id },
                Err(code) => ServerMessage::Error { message: code.into() },
            })
        }

        ClientMessage::Ping => {""")
