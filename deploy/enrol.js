
// This supplement is only served during host enrolment.
const enrol = document.createElement('button');
enrol.textContent = 'Copy signed host identity';
const help = document.createElement('p');
help.textContent = 'Connect HWC first and approve this origin. Then copy the signed identity into the server installer.';
const proof = document.createElement('textarea');
proof.readOnly = true;
proof.hidden = true;
proof.setAttribute('aria-label', 'Signed public host identity');
document.body.append(help, enrol, proof);
enrol.addEventListener('click', async () => {
  try {
    if (!client || !publicKey || typeof client.signJoiningNonce !== 'function')
      throw Error('Connect the matching HWC extension and approve this site first.');
    const origin = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(location.origin)));
    const label = new TextEncoder().encode('imposter-server-host-v1\0');
    const nonce = Uint8Array.from(HOST_CHALLENGE.match(/../g), byte => parseInt(byte, 16));
    const message = new Uint8Array(label.length + origin.length + nonce.length);
    message.set(label);
    message.set(origin, label.length);
    message.set(nonce, label.length + origin.length);
    const signature = await client.signJoiningNonce(message);
    if (!(signature instanceof Uint8Array) || signature.length !== 64)
      throw Error('HWC did not return a complete public signature.');
    proof.value = publicKey + '.' + btoa(String.fromCharCode(...signature));
    proof.hidden = false;
    proof.select();
    try {
      await navigator.clipboard.writeText(proof.value);
      status('Signed public identity copied. Paste it into the installer.');
    } catch {
      status('Copy the selected signed public identity and paste it into the installer.');
    }
  } catch (error) {
    status(error.message, true);
  }
});
