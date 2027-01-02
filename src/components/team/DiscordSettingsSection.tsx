'use client';

import { toast } from 'sonner';
import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Switch } from '@/components/ui/Switch';
import { updateDiscordSettings } from '@/lib/repositories/teams';
import { firebaseFunctionsErrorMessage } from '@/lib/firebase/errors';
import { DiscordBriefSettings } from '@/components/team/DiscordBriefSettings';
import type { User } from 'firebase/auth';
import type { DiscordTeamConfig } from '@/types/entities';

interface DiscordSettingsSectionProps {
  teamId: string;
}

// Bot 招待後、保存前のサーバーのチャンネル一覧を取る
async function fetchPendingChannels(nonce: string, user: User) {
  const res = await fetch(`/api/discord/pending-channels?nonce=${nonce}`, {
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
  });
  if (!res.ok) throw new Error(`pending-channels: ${res.status}`);
  return (await res.json()) as {
    guildId: string;
    channels: Array<{ id: string; name: string }>;
  };
}

/**
 * チーム設定画面の Discord 連携セクション。
 * メンバーのみ設定変更可。呼び出し元はメンバーにだけ描画し、ユーザーかチームが替われば key で作り直す。
 *
 * 3つの状態を管理する:
 * - 未招待: 「Botをサーバーに追加」ボタンを表示
 * - channel-select: Bot招待完了後、通知チャンネルを選択
 * - 招待済み: 接続済み状態を表示（チャンネル名 + 解除ボタン）
 *
 * 設定を読み込めなかったときは、上のどれも出さず、再読み込みだけを出す（IN-031）。
 */
export function DiscordSettingsSection({ teamId }: DiscordSettingsSectionProps) {
  const idToken = useAuthStore((s) => s.idToken);
  const currentUser = useAuthStore((s) => s.currentUser);
  const searchParams = useSearchParams();
  const discordParam = searchParams.get('discord');
  const nonce = searchParams.get('nonce');

  const [config, setConfig] = useState<DiscordTeamConfig | null>(null);
  const [loadedTeamId, setLoadedTeamId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // error と分ける。同じ state だと、後から失敗したチャンネル一覧の文言で上書きされる
  const [loadFailed, setLoadFailed] = useState(false);

  // チャンネル選択モード用の state
  const [pendingGuildId, setPendingGuildId] = useState<string | null>(null);
  const [availableChannels, setAvailableChannels] = useState<Array<{ id: string; name: string }>>(
    []
  );
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [savingChannel, setSavingChannel] = useState(false);

  // 接続済み状態からの通知チャンネル変更用の state
  const [channelEditOpen, setChannelEditOpen] = useState(false);
  const [loadingGuildChannels, setLoadingGuildChannels] = useState(false);
  const [guildChannels, setGuildChannels] = useState<Array<{ id: string; name: string }>>([]);
  const [editChannelId, setEditChannelId] = useState('');
  const [savingChannelChange, setSavingChannelChange] = useState(false);

  // 通知トグル（未設定はデフォルト有効）
  const [notifyOnTaskCreate, setNotifyOnTaskCreate] = useState(true);
  const [notifyOnTaskUpdate, setNotifyOnTaskUpdate] = useState(true);
  const [notifyOnCollabCreate, setNotifyOnCollabCreate] = useState(true);
  const [notifyOnCollabResponse, setNotifyOnCollabResponse] = useState(true);
  const [notifyBefore1h, setNotifyBefore1h] = useState(true);
  const [notifyBefore15min, setNotifyBefore15min] = useState(true);
  const [savingNotify, setSavingNotify] = useState(false);
  // 解除の応答待ち。解除と保存が重なると、解除した設定が表示や保存に戻る
  const [disconnecting, setDisconnecting] = useState(false);

  const notifyDisabled = savingNotify || disconnecting;
  const loading = loadedTeamId !== teamId;
  const pendingNonce = discordParam === 'channel-select' && nonce ? nonce : null;

  // 取得した設定を画面に反映する。設定が無いときのトグルは、接続済みになるまで表示しない
  const applyConfig = useCallback((cfg: DiscordTeamConfig | null) => {
    setConfig(cfg);
    if (!cfg) return;
    setNotifyOnTaskCreate(cfg.notifyOnTaskCreate);
    setNotifyOnTaskUpdate(cfg.notifyOnTaskUpdate);
    setNotifyOnCollabCreate(cfg.notifyOnCollabCreate);
    setNotifyOnCollabResponse(cfg.notifyOnCollabResponse);
    setNotifyBefore1h(cfg.notifyBefore1h);
    setNotifyBefore15min(cfg.notifyBefore15min);
  }, []);

  // Admin SDK 経由で設定を取得（クライアントSDKのセキュリティルール問題を回避）
  // ストアの idToken に依存させない。更新のたびに読み直すと、保存・解除と重なって表示が食い違う（#784 #785 #787）
  const fetchConfig = useCallback(async (): Promise<DiscordTeamConfig | null> => {
    if (!currentUser) return null;
    const res = await fetch(`/api/discord/get-config?teamId=${teamId}`, {
      headers: { Authorization: `Bearer ${await currentUser.getIdToken()}` },
    });
    // HTTP エラーを「設定が無い」（null）と同じ扱いにしない
    if (!res.ok) throw new Error(`get-config: ${res.status}`);
    const data = (await res.json()) as { config: DiscordTeamConfig | null };
    return data.config;
  }, [currentUser, teamId]);

  // 設定を読み込む
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;

    fetchConfig()
      .then((cfg) => {
        if (!cancelled) applyConfig(cfg);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadedTeamId(teamId);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [teamId, currentUser, fetchConfig, applyConfig]);

  // URL クエリパラメータから Bot 招待フローの状態を読み取る
  useEffect(() => {
    if (pendingNonce) {
      if (!currentUser) return;
      fetchPendingChannels(pendingNonce, currentUser)
        .then((data) => {
          setPendingGuildId(data.guildId);
          setAvailableChannels(data.channels);
          if (data.channels[0]) {
            setSelectedChannelId(data.channels[0].id);
          }
        })
        .catch(() => setError('チャンネル一覧の取得に失敗しました'));
      return;
    }

    if (discordParam === 'cancelled') {
      showToast('error', 'Bot招待がキャンセルされました');
    } else if (discordParam === 'error') {
      const reason = searchParams.get('reason');
      const messages: Record<string, string> = {
        'already-linked': 'このDiscordサーバーは既に別チームが使用中です',
        'invalid-nonce': '招待セッションが無効です。やり直してください',
        'nonce-expired': '招待セッションが期限切れです。やり直してください',
        'channel-fetch-failed': 'チャンネル一覧の取得に失敗しました',
        'invalid-params': '不正なパラメータです',
        'duplicate-check-failed': '連携状態の確認に失敗しました。時間をおいて再度お試しください',
      };
      showToast('error', messages[reason ?? ''] ?? 'エラーが発生しました');
    }
  }, [discordParam, pendingNonce, searchParams, currentUser]);

  function showToast(type: 'success' | 'error', message: string) {
    toast[type](message);
  }

  async function handleBotInvite() {
    if (!idToken) {
      setError('ログイン状態を確認できません。再度ログインしてください。');
      return;
    }
    setError(null);
    try {
      const res = await fetch('/api/discord/bot-invite-start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ teamId }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? 'Bot招待の開始に失敗しました');
      }
      const { authUrl } = (await res.json()) as { authUrl: string };
      window.location.href = authUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bot招待の開始に失敗しました');
    }
  }

  /**
   * 使い終わった招待のクエリを URL から消す。残すと、再読み込みで消費済みの nonce を読み、失敗の文言が出る。
   * router.replace は使わない。応答を待つ間に別の画面へ移っていると、この画面へ引き戻す
   */
  function clearInviteQuery() {
    const url = new URL(window.location.href);
    url.searchParams.delete('discord');
    url.searchParams.delete('nonce');
    window.history.replaceState(null, '', url);
  }

  async function handleChannelSave() {
    if (!idToken || !pendingNonce || !pendingGuildId || !selectedChannelId) return;
    setSavingChannel(true);
    setError(null);
    try {
      const res = await fetch('/api/discord/save-guild-config', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          teamId,
          guildId: pendingGuildId,
          channelId: selectedChannelId,
          nonce: pendingNonce,
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? '設定の保存に失敗しました');
      }
      clearInviteQuery();
      setPendingGuildId(null);
      setAvailableChannels([]);
      showToast('success', 'Discord Botを接続しました！');
      // 保存は成功している。再読み込みの失敗を保存の失敗として表示しない
      await fetchConfig()
        .then(applyConfig)
        .catch(() => setLoadFailed(true));
    } catch (err) {
      setError(err instanceof Error ? err.message : '設定の保存に失敗しました');
    } finally {
      setSavingChannel(false);
    }
  }

  /** 接続済みサーバーのチャンネル一覧を取得して変更フォームを開く */
  async function handleOpenChannelEdit() {
    if (!idToken) {
      setError('ログイン状態を確認できません。再度ログインしてください。');
      return;
    }
    setError(null);
    setLoadingGuildChannels(true);
    try {
      const res = await fetch(`/api/discord/guild-channels?teamId=${teamId}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? 'チャンネル一覧の取得に失敗しました');
      }
      const data = (await res.json()) as { channels: Array<{ id: string; name: string }> };
      setGuildChannels(data.channels);
      // 現在の通知チャンネルを初期選択（削除済みの場合は先頭）
      const current = data.channels.find((c) => c.id === config?.channelId);
      setEditChannelId(
        current?.id ?? (data.channels[0] as (typeof data.channels)[number] | undefined)?.id ?? ''
      );
      setChannelEditOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'チャンネル一覧の取得に失敗しました');
    } finally {
      setLoadingGuildChannels(false);
    }
  }

  /** 変更後の通知チャンネルを保存する */
  async function handleChannelChangeSave() {
    if (!idToken || !editChannelId) return;
    setSavingChannelChange(true);
    setError(null);
    try {
      const res = await fetch('/api/discord/update-channel', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ teamId, channelId: editChannelId }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? '通知チャンネルの変更に失敗しました');
      }
      setChannelEditOpen(false);
      showToast('success', '通知チャンネルを変更しました');
      // 読み直さない。読み直すと、応答待ちのトグルの表示を保存前の値で上書きする
      const channelName = guildChannels.find((c) => c.id === editChannelId)?.name;
      setConfig((prev) => prev && { ...prev, channelId: editChannelId, channelName });
    } catch (err) {
      setError(err instanceof Error ? err.message : '通知チャンネルの変更に失敗しました');
    } finally {
      setSavingChannelChange(false);
    }
  }

  async function handleDisconnect() {
    if (!idToken) return;
    // 登録解除は Bot のサーバー退出・コマンド削除を伴い、再連携には再招待が必要
    if (
      !confirm(
        'Discord の登録を解除しますか？\nBot がサーバーから退出し、スラッシュコマンドと通知設定も削除されます。再度使うには招待からやり直しになります。'
      )
    ) {
      return;
    }
    setError(null);
    setDisconnecting(true);
    try {
      // Discord 側（コマンド・Bot 参加・セッション）と Firestore 側（連携情報・通知設定）を
      // まとめて削除する Admin SDK 経由の API を呼ぶ
      const res = await fetch('/api/discord/disconnect-guild', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ teamId }),
      });
      if (!res.ok) throw new Error('登録解除に失敗しました');

      // config ドキュメントごと削除されるため、UI 状態も未連携へ戻す
      setConfig(null);
      setChannelEditOpen(false);
      showToast('success', 'Discord の登録を解除しました');
    } catch {
      setError('解除に失敗しました');
    } finally {
      setDisconnecting(false);
    }
  }

  /** 接続済みトグルの即時保存。表示を先に切り替え、保存に失敗したら戻す（UI-044） */
  async function persistNotify(
    setValue: (v: boolean) => void,
    value: boolean,
    next: {
      notifyOnTaskCreate: boolean;
      notifyOnTaskUpdate: boolean;
      notifyOnCollabCreate: boolean;
      notifyOnCollabResponse: boolean;
      notifyBefore1h: boolean;
      notifyBefore15min: boolean;
    }
  ) {
    // 1 回の保存が 6 値をまとめて書くので、保存を重ねると、片方だけ失敗したときに表示と保存済みの値が食い違う
    if (savingNotify) return;
    setValue(value);
    setSavingNotify(true);
    try {
      await updateDiscordSettings({ teamId, ...next });
    } catch (err) {
      setValue(!value);
      // 接続の解除は何度試しても失敗するので、再試行を促さず理由を出す（IN-011-1）
      showToast(
        'error',
        (err as { code?: unknown }).code === 'functions/failed-precondition'
          ? firebaseFunctionsErrorMessage(err)
          : '保存に失敗しました。もう一度お試しください。'
      );
    } finally {
      setSavingNotify(false);
    }
  }

  if (loading) {
    return (
      <Card noPadding>
        <CardHeader title="Discord 連携" />
        <div className="p-[18px]">
          <p className="text-[13px] text-text-muted">読み込み中...</p>
        </div>
      </Card>
    );
  }

  // 接続済みかが分からないまま保存すると、保存済みの接続先を上書きする
  if (loadFailed) {
    return (
      <Card noPadding>
        <CardHeader title="Discord 連携" />
        <div className="p-[18px] space-y-3">
          <p className="text-[12px] text-live bg-live/10 border border-live/30 rounded-[8px] px-3 py-2">
            設定の読み込みに失敗しました
          </p>
          <Button size="sm" variant="secondary" onClick={() => window.location.reload()}>
            再読み込み
          </Button>
        </div>
      </Card>
    );
  }

  const isConnected = !!config?.guildId && !!config.channelId;
  const isChannelSelectMode = !!pendingNonce && availableChannels.length > 0;

  return (
    <Card noPadding>
      <CardHeader title="Discord 連携" />
      <div className="p-[18px] space-y-5">
        <p className="text-[13px] text-text-muted">
          Discord サーバーに RisukeruGG Bot を追加すると、タスク・コラボ通知や AI
          アシスタントが使えます。
        </p>

        {error && (
          <p className="text-[12px] text-live bg-live/10 border border-live/30 rounded-[8px] px-3 py-2">
            {error}
          </p>
        )}

        {/* ── 接続済み表示 ── */}
        {isConnected && (
          <div className="space-y-3">
            <div className="flex items-center gap-3 p-3 rounded-[10px] border border-border bg-surface">
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center text-sm"
                style={{ background: 'rgba(88,101,242,0.15)', color: '#5865F2' }}
              >
                🎮
              </div>
              <div className="flex-1">
                <p className="text-[13px] font-semibold text-text">Discord Bot 接続済み</p>
                <p className="text-[11px] text-text-muted">
                  通知チャンネル:{' '}
                  {config.channelName ? `#${config.channelName}` : `ID: ${config.channelId}`}
                </p>
              </div>
              <Badge variant="success">接続済み</Badge>
            </div>

            {/* ── 通知チャンネル変更フォーム ── */}
            {channelEditOpen ? (
              <div className="space-y-3 p-3 rounded-[10px] border border-border bg-surface">
                <p className="text-[12px] font-semibold text-text">通知チャンネルを変更</p>
                <select
                  value={editChannelId}
                  onChange={(e) => setEditChannelId(e.target.value)}
                  className="w-full bg-surface border border-border rounded-[8px] px-3 py-2 text-[13px] text-text focus:outline-none focus:border-primary"
                >
                  {guildChannels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      #{ch.name}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-3">
                  <Button
                    onClick={handleChannelChangeSave}
                    loading={savingChannelChange}
                    disabled={!editChannelId}
                    size="sm"
                  >
                    保存する
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setChannelEditOpen(false)}>
                    キャンセル
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-4">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleOpenChannelEdit}
                  disabled={loadingGuildChannels || disconnecting}
                >
                  {loadingGuildChannels ? 'チャンネル取得中...' : '通知チャンネルを変更する'}
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  className="hover:bg-danger-tint hover:text-danger"
                  onClick={handleDisconnect}
                  disabled={
                    savingNotify || loadingGuildChannels || savingChannelChange || disconnecting
                  }
                >
                  登録を解除する
                </Button>
              </div>
            )}
          </div>
        )}

        {/* ── チャンネル選択モード ── */}
        {!isConnected && isChannelSelectMode && (
          <div className="space-y-4">
            <div className="p-3 rounded-[10px] border border-border bg-surface">
              <p className="text-[12px] font-semibold text-text mb-1">
                ✅ Bot がサーバーに参加しました
              </p>
              <p className="text-[11px] text-text-muted">通知を送るチャンネルを選択してください</p>
            </div>
            <div>
              <p className="text-[12px] font-semibold text-text mb-2">通知チャンネル</p>
              <select
                value={selectedChannelId}
                onChange={(e) => setSelectedChannelId(e.target.value)}
                className="w-full bg-surface border border-border rounded-[8px] px-3 py-2 text-[13px] text-text focus:outline-none focus:border-primary"
              >
                {availableChannels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    #{ch.name}
                  </option>
                ))}
              </select>
            </div>
            <Button
              onClick={handleChannelSave}
              loading={savingChannel}
              disabled={!selectedChannelId}
              size="sm"
            >
              保存する
            </Button>
          </div>
        )}

        {/* ── 未招待: Bot 招待ボタン ── */}
        {!isConnected && !isChannelSelectMode && (
          <div className="space-y-4">
            <Button
              onClick={handleBotInvite}
              variant="secondary"
              size="sm"
              style={{
                background: 'rgba(88,101,242,0.15)',
                color: '#5865F2',
                borderColor: 'rgba(88,101,242,0.4)',
              }}
            >
              <span className="mr-1.5">🎮</span>
              Botをサーバーに追加
            </Button>
          </div>
        )}

        {/* ── タスクのスレッドとダイジェスト（IN-023 / IN-027） ── */}
        {isConnected && idToken && (
          <DiscordBriefSettings teamId={teamId} idToken={idToken} config={config} />
        )}

        {/* ── 接続済みの場合の通知設定トグル ── */}
        {isConnected && (
          <div className="space-y-3 border-t border-border pt-4">
            <p className="text-[12px] font-semibold text-text">通知タイミング</p>
            <ToggleRow
              label="タスク作成時に通知"
              checked={notifyOnTaskCreate}
              disabled={notifyDisabled}
              onChange={(v) => {
                void persistNotify(setNotifyOnTaskCreate, v, {
                  notifyOnTaskCreate: v,
                  notifyOnTaskUpdate,
                  notifyOnCollabCreate,
                  notifyOnCollabResponse,
                  notifyBefore1h,
                  notifyBefore15min,
                });
              }}
            />
            <ToggleRow
              label="タスク変更時に通知"
              checked={notifyOnTaskUpdate}
              disabled={notifyDisabled}
              onChange={(v) => {
                void persistNotify(setNotifyOnTaskUpdate, v, {
                  notifyOnTaskCreate,
                  notifyOnTaskUpdate: v,
                  notifyOnCollabCreate,
                  notifyOnCollabResponse,
                  notifyBefore1h,
                  notifyBefore15min,
                });
              }}
            />
            <ToggleRow
              label="コラボ調整の作成時に通知"
              checked={notifyOnCollabCreate}
              disabled={notifyDisabled}
              onChange={(v) => {
                void persistNotify(setNotifyOnCollabCreate, v, {
                  notifyOnTaskCreate,
                  notifyOnTaskUpdate,
                  notifyOnCollabCreate: v,
                  notifyOnCollabResponse,
                  notifyBefore1h,
                  notifyBefore15min,
                });
              }}
            />
            <ToggleRow
              label="コラボ調整への回答時に通知"
              checked={notifyOnCollabResponse}
              disabled={notifyDisabled}
              onChange={(v) => {
                void persistNotify(setNotifyOnCollabResponse, v, {
                  notifyOnTaskCreate,
                  notifyOnTaskUpdate,
                  notifyOnCollabCreate,
                  notifyOnCollabResponse: v,
                  notifyBefore1h,
                  notifyBefore15min,
                });
              }}
            />
            <ToggleRow
              label="スケジュール開始1時間前に通知"
              checked={notifyBefore1h}
              disabled={notifyDisabled}
              onChange={(v) => {
                void persistNotify(setNotifyBefore1h, v, {
                  notifyOnTaskCreate,
                  notifyOnTaskUpdate,
                  notifyOnCollabCreate,
                  notifyOnCollabResponse,
                  notifyBefore1h: v,
                  notifyBefore15min,
                });
              }}
            />
            <ToggleRow
              label="スケジュール開始15分前に通知"
              checked={notifyBefore15min}
              disabled={notifyDisabled}
              onChange={(v) => {
                void persistNotify(setNotifyBefore15min, v, {
                  notifyOnTaskCreate,
                  notifyOnTaskUpdate,
                  notifyOnCollabCreate,
                  notifyOnCollabResponse,
                  notifyBefore1h,
                  notifyBefore15min: v,
                });
              }}
            />
          </div>
        )}
      </div>
    </Card>
  );
}

/** ON/OFF トグル行 */
function ToggleRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Switch
      label={label}
      checked={checked}
      onCheckedChange={onChange}
      disabled={disabled}
      className="flex justify-between"
    />
  );
}
