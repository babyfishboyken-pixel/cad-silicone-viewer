import React, { useState } from 'react';
import {
  Activity,
  Check,
  Cloud,
  Copy,
  KeyRound,
  Link2,
  PlayCircle,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { pingGas } from '../services/gasApi';
import type { GasConfig } from '../types/project';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  config: GasConfig;
  isDemoMode: boolean;
  activeProjectName: string;
  showDeleteCurrent?: boolean;
  onSaveAndConnect: (cfg: GasConfig) => Promise<void>;
  onSwitchDemo: () => void;
  onClearConfig: () => void;
  onDeleteCurrentProject: () => Promise<void>;
  onForceRefreshApp?: () => Promise<void> | void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  config,
  isDemoMode,
  activeProjectName,
  showDeleteCurrent = true,
  onSaveAndConnect,
  onSwitchDemo,
  onClearConfig,
  onDeleteCurrentProject,
  onForceRefreshApp,
}) => {
  const [url, setUrl] = useState(config.url);
  const [secret, setSecret] = useState(config.secret);
  const [engineUrl, setEngineUrl] = useState(config.engineUrl || '');
  const [connecting, setConnecting] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [pingSuccess, setPingSuccess] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [refreshingApp, setRefreshingApp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  React.useEffect(() => {
    if (open) {
      setUrl(config.url);
      setSecret(config.secret);
      setEngineUrl(config.engineUrl || '');
      setError(null);
      setPingSuccess(null);
      setCopiedLink(false);
    }
  }, [open, config]);

  if (!open) return null;

  const handlePing = async () => {
    if (!url.trim()) {
      setError('請先輸入 Google Apps Script Web App 網址');
      return;
    }
    setPinging(true);
    setError(null);
    setPingSuccess(null);
    try {
      const res = await pingGas({
        url: url.trim(),
        secret: secret.trim(),
        engineUrl: engineUrl.trim(),
      });
      const ver = res.gas_version ? String(res.gas_version).trim() : '';
      const isV4 = /^([4-9]|\d{2,})\./.test(ver);
      const verNote = isV4
        ? `（GAS v${ver} · 已啟用 Gzip＋Drive 大案場極速存檔）`
        : '（舊版 GAS，建議更新部署 Code.gs v4.1 以支援多樓層極速存檔、刪除與改名）';
      setPingSuccess(`連線正常：${res.message || 'OK'}${verNote}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ping 測試失敗');
    } finally {
      setPinging(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() && !engineUrl.trim()) {
      setError('請輸入 Google Apps Script Web App 網址或遠端電腦轉檔網址');
      return;
    }
    setConnecting(true);
    setError(null);
    setPingSuccess(null);
    try {
      await onSaveAndConnect({
        url: url.trim(),
        secret: secret.trim(),
        engineUrl: engineUrl.trim().replace(/\/+$/, ''),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '連線失敗，請檢查網址與 Secret');
    } finally {
      setConnecting(false);
    }
  };

  const handleCopyMagicLink = async () => {
    if (!url.trim() && !engineUrl.trim()) return;
    const base = window.location.origin + window.location.pathname;
    const qp = new URLSearchParams();
    if (url.trim()) qp.set('url', url.trim());
    if (secret.trim()) qp.set('secret', secret.trim());
    if (engineUrl.trim()) qp.set('engine', engineUrl.trim().replace(/\/+$/, ''));
    const magic = `${base}?${qp.toString()}`;
    try {
      await navigator.clipboard.writeText(magic);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setError('瀏覽器不支援自動複製，請手動分享設定值');
    }
  };

  const handleDeleteProject = async () => {
    const confirmed = window.confirm(
      `確定要從 Google 試算表永久刪除雲端案場「${activeProjectName}」嗎？此動作無法復原。`
    );
    if (!confirmed) return;
    setDeleting(true);
    setError(null);
    try {
      await onDeleteCurrentProject();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '刪除案場失敗');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-100">雲端連線與轉檔通道設定</h2>
              <p className="text-xs text-slate-400">
                {isDemoMode ? '目前為本機 Demo 範例模式' : '已綁定 Google Apps Script 雲端試算表'}
              </p>
              <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                版本型號：{__APP_FULL_VERSION__}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
            aria-label="關閉設定"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleConnect} className="p-5 space-y-4 overflow-y-auto">
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3.5 flex gap-3 items-start">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-200/90 leading-relaxed">
              <strong>嚴格資安保護：</strong>所有網址與金鑰僅存於您的瀏覽器{' '}
              <code className="px-1 py-0.5 rounded bg-slate-950/70 text-emerald-300">LocalStorage</code>
              。支援網址參數{' '}
              <code className="px-1 py-0.5 rounded bg-slate-950/70 text-emerald-300">
                ?url=...&amp;secret=...&amp;engine=...
              </code>{' '}
              一鍵綁定並立即清除網址列敏感參數。
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-sky-400" />
              Google Apps Script 部署網址 (Web App URL)
            </label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/....../exec"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              API Secret（雲端與電腦轉檔共用驗證密鑰）
            </label>
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder="輸入您的 API Secret"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-emerald-400" />
              遠端電腦轉檔網址 (Tailscale / HTTPS 通道，選填)
            </label>
            <input
              type="url"
              value={engineUrl}
              onChange={(e) => setEngineUrl(e.target.value)}
              placeholder="https://my-pc.tailxxxx.ts.net"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
            />
            <p className="text-[11px] text-slate-500">
              手機／平板端將透過此 HTTPS 通道直連家裡電腦 ODA 引擎轉檔（不需輪詢，隨點即測）。
            </p>
          </div>

          {pingSuccess && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-3.5 py-2.5 text-xs text-emerald-200">
              ✅ {pingSuccess}
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="submit"
              disabled={connecting}
              className="w-full py-3 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 active:scale-[0.99] disabled:opacity-50 text-slate-950 font-bold text-sm transition flex items-center justify-center gap-2"
            >
              <Cloud className="w-4 h-4" />
              {connecting ? '儲存並連線中...' : '儲存並連線雲端'}
            </button>

            <button
              type="button"
              onClick={() => void handlePing()}
              disabled={pinging || !url.trim()}
              className="w-full py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-emerald-300 font-semibold text-sm transition flex items-center justify-center gap-2 border border-slate-700"
            >
              <Activity className={`w-4 h-4 ${pinging ? 'animate-pulse' : ''}`} />
              {pinging ? '測試中...' : '測試 GAS 連線'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onSwitchDemo();
              onClose();
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-200 font-semibold text-xs transition flex items-center justify-center gap-2 border border-slate-800"
          >
            <PlayCircle className="w-4 h-4 text-emerald-400" />
            切換至內建範例案場 (Demo)
          </button>

          {onForceRefreshApp && (
            <div className="pt-2 border-t border-slate-800 space-y-1.5">
              <button
                type="button"
                disabled={refreshingApp}
                onClick={async () => {
                  setRefreshingApp(true);
                  setError(null);
                  try {
                    await onForceRefreshApp();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : '強制更新與清快取失敗');
                    setRefreshingApp(false);
                  }
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-50 text-sky-300 border border-sky-500/30 text-xs font-semibold flex items-center justify-center gap-2 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingApp ? 'animate-spin' : ''}`} />
                {refreshingApp
                  ? '正在更新並清理快取...'
                  : '強制更新程式與清理圖面快取（保留連線設定與密鑰）'}
              </button>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                僅重新載入最新前端程式並清除瀏覽器內的舊案場／PDF 底圖快取（瘦身儲存空間），
                <strong>絕對不會清除</strong> LocalStorage 中的 GAS 網址、API Secret 與電腦轉檔網址。
              </p>
            </div>
          )}

          {showDeleteCurrent && !isDemoMode && config.url && (
            <div className="pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteProject()}
                className="w-full py-2.5 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 text-rose-300 border border-rose-500/30 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleting ? '刪除中...' : `從雲端刪除目前案場「${activeProjectName}」`}
              </button>
            </div>
          )}

          <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2 justify-between items-center">
            <button
              type="button"
              onClick={handleCopyMagicLink}
              disabled={!url.trim() && !engineUrl.trim()}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-800 disabled:opacity-40 text-sky-300 border border-slate-700/80 transition"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedLink ? '已複製手機一鍵綁定連結' : '複製手機一鍵綁定連結'}
            </button>

            <button
              type="button"
              onClick={() => {
                onClearConfig();
                setUrl('');
                setSecret('');
                setEngineUrl('');
              }}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg text-rose-400 hover:bg-rose-500/10 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清除本機憑證
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
