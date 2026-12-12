import { useEffect, useState } from 'react'
import { Download, RefreshCw, WifiOff, X } from 'lucide-react'

export default function PwaControls({ offline, editing, onReconnect }) {
  const [install, setInstall] = useState(null)
  const [waiting, setWaiting] = useState(null)
  const [help, setHelp] = useState(false)
  const [installed, setInstalled] = useState(() => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone)

  useEffect(() => {
    const onInstall = (event) => { event.preventDefault(); setInstall(event) }
    const onInstalled = () => { setInstalled(true); setInstall(null); setHelp(false) }
    const onUpdate = (event) => setWaiting(event.detail)
    window.addEventListener('beforeinstallprompt', onInstall)
    window.addEventListener('appinstalled', onInstalled)
    window.addEventListener('storage-update-ready', onUpdate)
    navigator.serviceWorker?.getRegistration().then((registration) => {
      if (registration?.waiting) setWaiting(registration.waiting)
    })
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstall)
      window.removeEventListener('appinstalled', onInstalled)
      window.removeEventListener('storage-update-ready', onUpdate)
    }
  }, [])

  async function installApp() {
    if (!install) { setHelp(!help); return }
    await install.prompt()
    await install.userChoice
    setInstall(null)
  }

  function updateApp() {
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
    waiting.postMessage({ type: 'SKIP_WAITING' })
  }

  return <div className="pwa-controls no-print">
    {offline && <div className="connection-note" role="status"><WifiOff size={18} /><span>Без сети. Доступны ранее загруженные ящики. Для сохранения нужен интернет.</span><button className="secondary" onClick={onReconnect}>Проверить связь</button></div>}
    {waiting && <div className="update-note" role="status"><span>{editing ? 'Обновление готово. Сначала сохраните изменения.' : 'Доступна новая версия приложения.'}</span><button className="secondary" disabled={editing || offline} onClick={updateApp}><RefreshCw size={16} /> Обновить</button></div>}
    {!installed && <button className="install-button" onClick={installApp}><Download size={16} /> Установить приложение</button>}
    {help && <div className="install-help"><div className="panel-title"><strong>Всегда под рукой</strong><button className="icon-button" aria-label="Закрыть подсказку" onClick={() => setHelp(false)}><X size={18} /></button></div><p>На iPhone откройте сайт в Safari, нажмите «Поделиться» и «На экран Домой». На Android и компьютере выберите «Установить приложение» в меню браузера.</p></div>}
  </div>
}
