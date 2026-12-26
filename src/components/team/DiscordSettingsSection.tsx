'use client';

import { toast } from 'sonner';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Switch } from '@/components/ui/Switch';
import { Input } from '@/components/ui/Input';
import { updateDiscordSettings } from '@/lib/repositories/teams';
import { DiscordBriefSettings } from '@/components/team/DiscordBriefSettings';
import type { DiscordTeamConfig } from '@/types/entities';

interface DiscordSettingsSectionProps {
  teamId: string;
  isMember: boolean;
}

// 設定の読み込みの失敗の文言。読み込みが成功したとき、この文言の表示だけを消す
const LOAD_ERROR_MESSAGE = '設定の読み込みに失敗しました';

// 読み込みの失敗の表示だけを消す（error は他の操作の失敗も入るので、他の文言は残す）
const clearLoadError = (prev: string | null) => (prev === LOAD_ERROR_MESSAGE ? null : prev);

// Bot 招待後、保存前のサーバーのチャンネル一覧を取る
async function fetchPendingChannels(nonce: string, idToken: string) {
  const res = await fetch(`/api/discord/pending-channels?nonce=${nonce}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) throw new Error(`pending-channels: ${res.status}`);
  return (await res.json()) as {
    guildId: string;
    channels: Array<{ id: string; name: string }>;
  };
}

/**
 * チーム設定画面の Discord 連携セクション。
 * メンバーのみ設定変更可（スタッフには非表示）。
 *
 * 3つの状態を管理する:
 * - 未招待: 「Botをサーバーに追加」ボタンを表示
 * - channel-select: Bot招待完了後、通知チャンネルを選択
 * - 招待済み: 接続済み状態を表示（チャンネル名 + 解除ボタン）
 */
export function DiscordSettingsSection({ teamId, isMember }: DiscordSettingsSectionProps) {
  const idToken = useAuthStore((s) => s.idToken);
  const searchParams = useSearchParams();
  const discordParam = searchParams.get('discord');
  const nonce = searchParams.get('nonce');

  const [config, setConfig] = useState<DiscordTeamConfig | null>(null);
  const [loadedTeamId, setLoadedTeamId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // チャンネル選択モード用の state
  const [dismissedNonce, setDismissedNonce] = useState<string | null>(null);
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

  // Sprint 1 Webhook 設定用の state（guildId 未設定時のみ表示）
  const [webhookUrl, setWebhookUrl] = useState('');
  // 通知トグル（未設定はデフォルト有効）
  const [notifyOnTaskCreate, setNotifyOnTaskCreate] = useState(true);
  const [notifyOnTaskUpdate, setNotifyOnTaskUpdate] = useState(true);
  const [notifyOnCollabCreate, setNotifyOnCollabCreate] = useState(true);
  const [notifyOnCollabResponse, setNotifyOnCollabResponse] = useState(true);
  const [notifyBefore1h, setNotifyBefore1h] = useState(true);
  const [notifyBefore15min, setNotifyBefore15min] = useState(true);
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [savingNotify, setSavingNotify] = useState(false);
  // 登録解除でトグルを初期値に戻した回数。解除をまたいだ保存の失敗で、初期値を書き換えないために見る
  const notifyResetCount = useRef(0);

  const loading = isMember && loadedTeamId !== teamId;
  const pendingNonce =
    discordParam === 'channel-select' && nonce && nonce !== dismissedNonce ? nonce : null;

  // Admin SDK 経由で設定を取得（クライアントSDKのセキュリティルール問題を回避）
  const fetchConfig = useCallback(async (): Promise<DiscordTeamConfig | null> => {
    if (!idToken) return null;
    const res = await fetch(`/api/discord/get-config?teamId=${teamId}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    // HTTP エラーを「設定が無い」（null）と同じ扱いにしない
    if (!res.ok) throw new Error(`get-config: ${res.status}`);
    const data = (await res.json()) as { config: DiscordTeamConfig | null };
    return data.config;
  }, [idToken, teamId]);

  // 設定を読み込む
  useEffect(() => {
    if (!isMember || !idToken) return;
    let cancelled = false;

    fetchConfig()
      .then((cfg) => {
        if (cancelled) return;
        setError(clearLoadError);
        setConfig(cfg);
        if (cfg) {
          setWebhookUrl(cfg.webhookUrl);
          setNotifyOnTaskCreate(cfg.notifyOnTaskCreate);
          setNotifyOnTaskUpdate(cfg.notifyOnTaskUpdate);
          setNotifyOnCollabCreate(cfg.notifyOnCollabCreate);
          setNotifyOnCollabResponse(cfg.notifyOnCollabResponse);
          setNotifyBefore1h(cfg.notifyBefore1h);
          setNotifyBefore15min(cfg.notifyBefore15min);
        } else {
          setWebhookUrl('');
          setNotifyOnTaskCreate(true);
          setNotifyOnTaskUpdate(true);
          setNotifyOnCollabCreate(true);
          setNotifyOnCollabResponse(true);
          setNotifyBefore1h(true);
          setNotifyBefore15min(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(LOAD_ERROR_MESSAGE);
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
  }, [teamId, isMember, idToken, fetchConfig]);

  // URL クエリパラメータから Bot 招待フローの状態を読み取る
  useEffect(() => {
    if (pendingNonce) {
      // idToken の取得前は待つ（取得後に fetchConfig が変わってこの effect が再実行される）
      if (!idToken) return;
      fetchPendingChannels(pendingNonce, idToken)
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

    if (discordParam === 'connected') {
      showToast('success', 'Discord Botを接続しました！');
      fetchConfig()
        .then(setConfig)
        .catch(() => setError(LOAD_ERROR_MESSAGE));
    } else if (discordParam === 'cancelled') {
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
  }, [discordParam, pendingNonce, searchParams, teamId, idToken, fetchConfig]);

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
      setDismissedNonce(pendingNonce);
      setPendingGuildId(null);
      setAvailableChannels([]);
      showToast('success', 'Discord Botを接続しました！');
      // 保存は成功している。再読み込みの失敗を保存の失敗として表示しない
      await fetchConfig()
        .then(setConfig)
        .catch(() => setError(LOAD_ERROR_MESSAGE));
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
      // 変更は成功している。再読み込みの失敗を変更の失敗として表示しない
      await fetchConfig()
        .then(setConfig)
        .catch(() => setError(LOAD_ERROR_MESSAGE));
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

      // config ドキュメントごと削除されるため、UI 状態も未連携・初期値へ戻す
      setConfig(null);
      setChannelEditOpen(false);
      setWebhookUrl('');
      notifyResetCount.current += 1;
      setNotifyOnTaskCreate(true);
      setNotifyOnTaskUpdate(true);
      setNotifyOnCollabCreate(true);
      setNotifyOnCollabResponse(true);
      setNotifyBefore1h(true);
      setNotifyBefore15min(true);
      showToast('success', 'Discord の登録を解除しました');
    } catch {
      setError('解除に失敗しました');
    }
  }

  async function handleWebhookSave(e: React.SubmitEvent) {
    e.preventDefault();
    setSavingWebhook(true);
    setError(null);
    try {
      await updateDiscordSettings({
        teamId,
        webhookUrl,
        notifyOnTaskCreate,
        notifyOnTaskUpdate,
        notifyOnCollabCreate,
        notifyOnCollabResponse,
        notifyBefore1h,
        notifyBefore15min,
      });
      showToast('success', 'Discord 通知設定を保存しました');
    } catch {
      showToast('error', '保存に失敗しました。もう一度お試しください。');
    } finally {
      setSavingWebhook(false);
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
    const resetCount = notifyResetCount.current;
    setValue(value);
    setSavingNotify(true);
    try {
      await updateDiscordSettings({
        teamId,
        webhookUrl: config?.webhookUrl ?? '',
        ...next,
      });
    } catch {
      if (notifyResetCount.current === resetCount) setValue(!value);
      showToast('error', '保存に失敗しました。もう一度お試しください。');
    } finally {
      setSavingNotify(false);
    }
  }

  // メンバー以外には表示しない
  if (!isMember) return null;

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
                  disabled={loadingGuildChannels}
                >
                  {loadingGuildChannels ? 'チャンネル取得中...' : '通知チャンネルを変更する'}
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  className="hover:bg-danger-tint hover:text-danger"
                  onClick={handleDisconnect}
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

            {/* Sprint 1 フォールバック: Webhook URL 設定 */}
            <details className="text-[12px] text-text-muted">
              <summary className="cursor-pointer hover:text-text transition-colors">
                Webhook URL で通知する（旧方式）
              </summary>
              <form onSubmit={handleWebhookSave} className="mt-3 space-y-4">
                <div>
                  <Input
                    label="Webhook URL"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://discord.com/api/webhooks/..."
                    type="url"
                  />
                  <p className="text-[11px] text-text-muted mt-1">
                    Discord のサーバー設定 → 連携サービス → ウェブフック → URL をコピー
                  </p>
                </div>
                <div className="space-y-3">
                  <p className="text-[12px] font-semibold text-text">通知タイミング</p>
                  <ToggleRow
                    label="タスク作成時に通知"
                    checked={notifyOnTaskCreate}
                    onChange={setNotifyOnTaskCreate}
                  />
                  <ToggleRow
                    label="タスク変更時に通知"
                    checked={notifyOnTaskUpdate}
                    onChange={setNotifyOnTaskUpdate}
                  />
                  <ToggleRow
                    label="コラボ調整の作成時に通知"
                    checked={notifyOnCollabCreate}
                    onChange={setNotifyOnCollabCreate}
                  />
                  <ToggleRow
                    label="コラボ調整への回答時に通知"
                    checked={notifyOnCollabResponse}
                    onChange={setNotifyOnCollabResponse}
                  />
                  <ToggleRow
                    label="スケジュール開始1時間前に通知"
                    checked={notifyBefore1h}
                    onChange={setNotifyBefore1h}
                  />
                  <ToggleRow
                    label="スケジュール開始15分前に通知"
                    checked={notifyBefore15min}
                    onChange={setNotifyBefore15min}
                  />
                </div>
                <Button type="submit" size="sm" loading={savingWebhook}>
                  保存する
                </Button>
              </form>
            </details>
          </div>
        )}

        {/* ── タスクのスレッドとダイジェスト（IN-023 / IN-027） ── */}
        {isConnected && idToken && (
          <DiscordBriefSettings
            key={`${config.briefChannelId ?? ''}:${config.digestChannelId ?? ''}:${config.digestTime ?? ''}`}
            teamId={teamId}
            idToken={idToken}
            config={config}
            onSaved={() => {
              void fetchConfig()
                .then((cfg) => {
                  setError(clearLoadError);
                  if (cfg) setConfig(cfg);
                })
                .catch(() => setError(LOAD_ERROR_MESSAGE));
            }}
          />
        )}

        {/* ── 接続済みの場合の通知設定トグル ── */}
        {isConnected && (
          <div className="space-y-3 border-t border-border pt-4">
            <p className="text-[12px] font-semibold text-text">通知タイミング</p>
            <ToggleRow
              label="タスク作成時に通知"
              checked={notifyOnTaskCreate}
              disabled={savingNotify}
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
              disabled={savingNotify}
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
              disabled={savingNotify}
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
              disabled={savingNotify}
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
              disabled={savingNotify}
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
              disabled={savingNotify}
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
