// Capa opcional: no modifica los datos ni el estado de autenticación de la agenda.
(() => {
  const panel = document.getElementById('pwaInstall');
  const button = document.getElementById('pwaInstallButton');
  const status = document.getElementById('pwaInstallStatus');
  const displayMode = window.matchMedia('(display-mode: standalone)');
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installPrompt = null;

  function isInstalled() {
    return displayMode.matches || navigator.standalone === true;
  }

  function updateVisibility() {
    panel.hidden = isInstalled() || (!installPrompt && !isIOS);
  }

  window.addEventListener('beforeinstallprompt', event => {
    if (isInstalled()) return;
    event.preventDefault();
    installPrompt = event;
    updateVisibility();
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    panel.hidden = true;
    status.hidden = true;
  });
  displayMode.addEventListener?.('change', updateVisibility);

  button.addEventListener('click', async () => {
    if (isInstalled()) return;
    if (installPrompt) {
      const promptEvent = installPrompt;
      installPrompt = null;
      button.disabled = true;
      try {
        await promptEvent.prompt();
        await promptEvent.userChoice;
      } catch (error) {
        console.warn('No se pudo mostrar el instalador de la aplicación.', error);
      } finally {
        button.disabled = false;
        updateVisibility();
      }
      return;
    }
    if (isIOS) {
      status.textContent = 'En Safari, toca Compartir, luego Añadir a pantalla de inicio y Añadir. Activa Abrir como app web si aparece.';
      status.hidden = !status.hidden;
    }
  });

  updateVisibility();

  // La instalación nativa y la web tradicional no dependen de este registro.
  // El navegador comprueba las nuevas versiones del worker sin forzar recargas.
  if (window.isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', {scope: './', updateViaCache: 'none'})
      .catch(error => console.warn('No se pudo registrar el Service Worker.', error));
  }
})();
