"""Installer and release-transaction regression tests independent of gameplay."""
from base64 import b64encode, urlsafe_b64encode
from contextlib import redirect_stdout
from copy import deepcopy
import hashlib
from io import StringIO
from pathlib import Path
import socket
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import MagicMock, patch
from zipfile import ZipFile

import diagnostics
import host
import operations
import releases
import settings

HERE = Path(__file__).resolve().parent


class ConfigurationTests(unittest.TestCase):
    def setUp(self):
        self.config = settings.read_json(HERE / "config.example.json")

    def test_resource_preflight_handles_an_uncreated_installation_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            with patch("host.shutil.disk_usage", wraps=shutil.disk_usage) as usage:
                self.assertGreater(host.free_disk_bytes(path / "new" / "instance"), 0)
                usage.assert_called_once_with(path)

    def test_reject_duplicate_urls_ports_malformed_bool_and_unreviewed_revision(self):
        for change in (
            {"gateway_origin": self.config["frontend_origin"]},
            {"ports": {**self.config["ports"], "gateway": self.config["ports"]["movement"]}},
            {"voice": "true"}, {"revision": "integration/browser-complete-gameplay"},
            {"bootstrap_url": "https://dev-test-bootstrap2.holochain.org"},
            {"bootstrap_url": "https://user:secret@relay.example.org/"},
            {"mode": "tailscale"}, {"directory": "/etc/imposter"},
        ):
            with self.subTest(change=change), self.assertRaises(settings.Error):
                settings.validate({**self.config, **change})

    def test_reject_port_collision_before_binding_other_services(self):
        with socket.socket() as occupied:
            occupied.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            occupied.bind(("127.0.0.1", 0))
            occupied.listen()
            self.config["ports"]["gateway"] = occupied.getsockname()[1]
            with self.assertRaisesRegex(settings.Error, "gateway cannot bind"):
                settings.check_ports(self.config, proxy=False, turn=False)

    def test_restore_ports_accept_recently_closed_tcp_connections(self):
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            address = listener.getsockname()
            with socket.create_connection(address, timeout=2) as client:
                connection, _ = listener.accept()
                connection.close()
                self.assertEqual(client.recv(1), b"")
        self.config["ports"]["gateway"] = address[1]
        settings.check_ports(self.config, proxy=False, turn=False)

    def test_distinct_port_tailscale_plan(self):
        self.config.update(mode="tailscale", bind="100.110.112.114",
                           frontend_origin="https://imposter.tail.ts.net:8443",
                           gateway_origin="https://imposter.tail.ts.net:8444")
        self.assertEqual(settings.validate(self.config)["bind"], "100.110.112.114")

    def test_units_keep_native_credential_and_proxy_routes_private(self):
        self.config["voice"] = False
        units = host.render_units(Path(self.config["directory"]), self.config)
        native = units["imposter-imposter-native.service"]
        self.assertIn("LoadCredential=native:", native)
        self.assertIn("RequiresMountsFor=/mnt/holochain/imposter-server", native)
        self.assertIn("User=ig-imposter", native)
        caddy = host.proxy_config(Path(self.config["directory"]), self.config)
        self.assertIn("tls internal", caddy)
        self.assertIn("respond @admin 404", caddy)
        self.assertIn("respond @voice 403", caddy)
        self.assertIn("root * \"/mnt/holochain/imposter-server/active/web/current\"", caddy)


class NativeRelayDiagnosticTests(unittest.TestCase):
    def setUp(self):
        self.config = settings.read_json(HERE / "config.example.json")

    @patch("diagnostics.subprocess.run")
    @patch("diagnostics.host.ctl")
    def test_reports_iroh_certificate_errors_without_printing_journal_contents(self, systemctl, journal):
        systemctl.return_value.stdout = "a" * 32 + "\n"
        journal.side_effect = [
            subprocess.CompletedProcess([], 0, "bootstrap: invalid peer certificate: UnknownIssuer", ""),
            subprocess.CompletedProcess([], 0, "iroh::socket::transports::relay: UnknownIssuer private.example", ""),
        ]
        with self.assertRaisesRegex(settings.Error, "gateway Iroh relay client reported UnknownIssuer") as error:
            diagnostics.check_native_relay_certificate_errors(self.config)
        self.assertNotIn("private.example", str(error.exception))
        for role, call in zip(("native", "gateway"), journal.call_args_list, strict=True):
            command = call.args[0]
            self.assertIn(host.role_unit(self.config, role), command)
            self.assertIn("_SYSTEMD_INVOCATION_ID=" + "a" * 32, command)

    @patch("diagnostics.subprocess.run")
    @patch("diagnostics.host.ctl")
    def test_distinguishes_no_matches_from_an_unreadable_journal(self, systemctl, journal):
        systemctl.return_value.stdout = "a" * 32 + "\n"
        journal.return_value = subprocess.CompletedProcess([], 1, "", "")
        diagnostics.check_native_relay_certificate_errors(self.config)
        journal.return_value = subprocess.CompletedProcess([], 1, "", "Permission denied")
        with self.assertRaisesRegex(settings.Error, "Cannot inspect the native service journal"):
            diagnostics.check_native_relay_certificate_errors(self.config)


class ReleaseTests(unittest.TestCase):
    def test_read_only_probe_can_allow_a_nonzero_exit(self):
        self.assertEqual(releases.command(["false"], check=False).returncode, 1)

    def test_gateway_accepts_an_injected_credential_without_relaxing_file_checks(self):
        with tempfile.TemporaryDirectory() as scratch, operations.reviewed_modules() as (deploy, _, __):
            root = Path(scratch)
            public = {"bootstrap_url": "https://bootstrap.example.org", "relay_url": "https://relay.example.org"}
            credential = "12" * 32
            secret_file = root / "admin"
            secret_file.write_text(credential)
            secret_file.chmod(0o440)
            paths = {"admin_secret_file": secret_file, "gateway_identity_file": root / "identity",
                     "gateway_session_db": root / "sessions"}
            with self.assertRaisesRegex(ValueError, "Restrict the gateway secret file"):
                deploy.gateway_environment(public, paths)
            environment = deploy.gateway_environment(public, paths, credential=credential)
            self.assertEqual(environment["H2HC_LINKER_ADMIN_SECRET"], credential)
            with self.assertRaisesRegex(ValueError, "32-byte hex"):
                deploy.gateway_environment(public, paths, credential="bad")

    def test_protected_native_runner_redacts_credential_and_lair_url(self):
        with tempfile.TemporaryDirectory() as scratch, operations.reviewed_modules() as (deploy, pkg, _):
            release = Path(scratch) / "release"
            happ = release / pkg.HAPP
            happ.parent.mkdir(parents=True)
            happ.write_bytes(b"test hApp")
            state = Path(scratch) / "state"
            state.mkdir()
            (state / ".hc").touch()
            public = {"bootstrap_url": "https://bootstrap.example.org", "relay_url": "https://relay.example.org"}
            releases.write_json(state / ".imposter-authority.json", {**public, "happ_sha256": releases.digest(happ)})
            credential = "test-authority-passphrase"
            child = MagicMock()
            child.__enter__.return_value = child
            child.stdout = iter(["# lair-keystore connection_url # protected\n",
                                 "Diagnostic " + credential + "\n", "Conductor ready.\n"])
            child.wait.return_value = 0
            output = StringIO()
            with patch.object(deploy, "verify_native_cli"), patch.object(deploy.subprocess, "Popen", return_value=child), \
                 patch.object(deploy, "getpass", side_effect=AssertionError("unexpected terminal prompt")), redirect_stdout(output):
                deploy.native_command("run-native", release, public, state, credential=credential)
            child.stdin.write.assert_called_once_with(credential + "\n")
            self.assertEqual(output.getvalue(), "Diagnostic [redacted]\nConductor ready.\n")

    def test_bad_archive_digest_prevents_copy(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            archive = root / "archive.zip"
            archive.write_bytes(b"changed")
            with self.assertRaisesRegex(settings.Error, "checksum"):
                releases.checked_copy(archive, root / "unpacked.zip", hashlib.sha256(b"reviewed").hexdigest())
            self.assertFalse((root / "unpacked.zip").exists())

    def test_zip_traversal_and_symlinks_are_rejected(self):
        from zipfile import ZipInfo
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            for name, attrs in (("../escaped", 0), ("link", 0o120777 << 16)):
                archive = root / "archive.zip"
                entry = ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = attrs
                with ZipFile(archive, "w") as zipped:
                    zipped.writestr(entry, "bytes")
                with self.assertRaises(settings.Error):
                    releases.unpack(archive, root / "unpacked")
            self.assertFalse((root / "escaped").exists())

    def test_identity_proof_binds_origin_and_nonce(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            origin = "https://imposter.example.org"
            nonce = "00" * 32
            key = root / "signing-key"
            message = root / "message"
            message.write_bytes(releases.host_message(origin, nonce))
            subprocess.run(["openssl", "genpkey", "-algorithm", "ED25519", "-out", key], check=True)
            public = subprocess.check_output(["openssl", "pkey", "-in", key, "-pubout", "-outform", "DER"])[-32:]
            sig = subprocess.check_output(["openssl", "pkeyutl", "-sign", "-inkey", key, "-rawin", "-in", message])
            parts = hashlib.blake2b(public, digest_size=16).digest()
            location = 0
            for index in range(0, 16, 4):
                location ^= int.from_bytes(parts[index:index + 4], "big")
            agent_bytes = bytes.fromhex("842024") + public + location.to_bytes(4, "big")
            agent = "u" + urlsafe_b64encode(agent_bytes).decode()
            proof = agent + "." + b64encode(sig).decode()
            self.assertEqual(releases.verify_host_proof(proof, origin, nonce), agent)
            tampered = "u" + urlsafe_b64encode(agent_bytes[:-1] + bytes([agent_bytes[-1] ^ 1])).decode()
            with self.assertRaises(settings.Error):
                releases.verify_host_proof(tampered + "." + b64encode(sig).decode(), origin, nonce)
            with self.assertRaises(settings.Error):
                releases.verify_host_proof(proof, origin, "11" * 32)
            with self.assertRaises(settings.Error):
                releases.verify_host_proof(proof, "https://other.example.org", nonce)


class TransactionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.config = settings.read_json(HERE / "config.example.json")
        self.config["directory"] = str(self.base)
        (self.base / "config/secrets").mkdir(parents=True)
        self.old = self.base / "releases" / ("a" * 64)
        self.new = self.base / "releases" / ("b" * 64)
        for release in (self.old, self.new):
            (release / "package").mkdir(parents=True)
            (release / "release.json").write_text("{}")
        operations.activate_pointer(self.base, self.old)
        operations.set_phase(self.base, installed=True)
        self.manifest = {"game": {"dna_hash": "dna"}, "pins": {}, "schema_version": 1,
                         "artifacts": {"chromium-hwc.zip": "chrome", "firefox-desktop-hwc.zip": "firefox",
                                       "backend/h2hc-linker-linux-x86_64": "gateway"}}

    def test_compatible_switch_and_rollback_use_complete_release_pointer(self):
        with patch.object(host, "active", return_value=True), patch.object(operations, "stop"), \
             patch.object(operations, "start"), patch.object(releases, "verify_release", return_value=self.manifest):
            operations.switch_release(self.base, self.config, self.new, backup=False)
            self.assertEqual(operations.pointer(self.base), self.new)
            self.assertEqual(operations.pointer(self.base, "previous"), self.old)
            operations.switch_release(self.base, self.config, self.old, backup=False)
            self.assertEqual(operations.pointer(self.base), self.old)
            self.assertFalse((self.base / "config/activation.json").exists())

    def test_failed_activation_recovers_original_pointer_and_saved_history(self):
        operations.activate_pointer(self.base, self.new, "previous")
        with patch.object(host, "active", return_value=True), patch.object(operations, "stop"), \
             patch.object(operations, "start", side_effect=[settings.Error("failed health probe"), None]), \
             patch.object(releases, "verify_release", return_value=self.manifest):
            with self.assertRaisesRegex(settings.Error, "failed health probe"):
                operations.switch_release(self.base, self.config, self.new, backup=False)
        self.assertEqual(operations.pointer(self.base), self.old)
        self.assertEqual(operations.pointer(self.base, "previous"), self.new)
        self.assertFalse((self.base / "config/activation.json").exists())

    def test_incompatible_native_and_gateway_rejected(self):
        for key in ("game", "artifacts"):
            with self.subTest(key=key):
                candidate = deepcopy(self.manifest)
                if key == "game":
                    candidate["game"]["dna_hash"] = "other-dna"
                else:
                    candidate["artifacts"]["backend/h2hc-linker-linux-x86_64"] = "other-gateway"
                with self.assertRaises(settings.Error):
                    operations.compatible(self.manifest, candidate)

    def test_cold_backup_file_contains_protected_state_and_no_browsers(self):
        native = "native-" + "0" * 16
        (self.base / "state" / native).mkdir(parents=True)
        (self.base / "state" / native / ".hc").write_text("native state")
        releases.switch_link(self.base / "state/native", Path(native))
        database = self.base / "state/gateway/sessions.sqlite"
        database.parent.mkdir()
        database.write_bytes(b"sqlite bytes")
        backup = self.base.parent / (self.base.name + ".tar.gz")
        self.addCleanup(backup.unlink, missing_ok=True)
        with patch.object(host, "active", return_value=True), patch.object(operations, "stop") as stop, \
             patch.object(operations, "start") as start, \
             patch.object(releases, "verify_release", return_value=self.manifest):
            operations.backup_create(self.base, self.config, backup)
            stop.assert_called_once()
            start.assert_called_once()
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)
        extracted = self.base / "restored"
        extracted.mkdir()
        releases.unpack(backup, extracted, limit=releases.MAX_BACKUP_BYTES)
        self.assertEqual((extracted / "state/gateway/sessions.sqlite").read_bytes(), database.read_bytes())
        self.assertEqual((extracted / "state" / native / ".hc").read_text(), "native state")
        self.assertEqual(settings.read_json(extracted / "backup.json")["active"], self.old.name)
        with tarfile.open(backup) as archive:
            files = archive.getnames()
            self.assertIn("state/" + native + "/.hc", files)
            self.assertIn("state/gateway/sessions.sqlite", files)
            self.assertIn("releases/" + self.old.name + "/release.json", files)
            self.assertFalse(any("profile" in path for path in files))


if __name__ == "__main__":
    unittest.main()
