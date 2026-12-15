// The Download apps popup, filled from downloads.json.
(() => {
  const dialog = document.getElementById('apps')
  document.getElementById('open-apps').addEventListener('click', () => dialog.showModal())
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close() })
  fetch('downloads.json', { cache: 'no-store' }).then((r) => r.json()).then((data) => {
    for (const item of data.installers) {
      const size = item.size >= 1e6 ? (item.size / 1048576).toFixed(1) + ' MB' : Math.round(item.size / 1024) + ' KB'
      const summary = document.querySelector(`[data-field="${item.platform}.summary"]`)
      if (summary) summary.textContent = `Version ${item.version} · Build ${item.build} · ${size}`
      const minimum = document.querySelector(`[data-field="${item.platform}.minimum"]`)
      if (minimum && item.minimum) minimum.textContent = item.minimum
      const link = document.querySelector(`[data-link="${item.platform}"]`)
      if (link && item.download_url) link.href = item.download_url
    }
  }).catch(() => {})
})()
