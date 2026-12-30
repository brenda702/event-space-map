// Runs before first paint so the saved theme never flashes.
(function () {
  var t = null
  try { t = localStorage.getItem('gridwell-theme') } catch (e) {}
  var dark = t === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : t !== 'light'
  document.documentElement.classList.toggle('dark', dark)
  document.querySelector('meta[name=theme-color]').content = dark ? '#18181B' : '#FAFAFA'
})()
