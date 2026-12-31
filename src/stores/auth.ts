import { create } from 'zustand';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  onAuthStateChanged,
  onIdTokenChanged,
  signInWithPopup,
  GoogleAuthProvider,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { auth } from '@/lib/firebase/client';
import { subscribeTeam, subscribeMembers, leaveSpecificTeam } from '@/lib/repositories/teams';
import { parseGoogleCalendarExports } from '@/lib/repositories/googleCalendarExports';
import { subscribeUserDoc } from '@/lib/repositories/users';
import { useGoogleCalendarExportStore } from '@/stores/googleCalendarExport';
import { parseThemePreference } from '@/lib/utils/theme';
import type { GoogleCalendarExport, Team, TeamMember, ThemePreference } from '@/types/entities';

/** 購読の状態。'loading' の間は、値が無いのか未着なのか区別できない */
type LoadStatus = 'loading' | 'ready' | 'error';

interface AuthState {
  currentUser: FirebaseUser | null;
  currentTeamId: string | null;
  /** 所属している全チームの ID リスト */
  teamIds: string[];
  currentTeam: Team | null;
  members: TeamMember[];
  loading: boolean;
  idToken: string | null;
  /** Google カレンダー書き出しの状態。キーは teamId */
  googleCalendarExports: Record<string, GoogleCalendarExport>;
  /** users/{uid}.theme。未設定・不正値は null（UI-037） */
  theme: ThemePreference | null;
  /** users/{uid} の購読。ドキュメントが無いと分かった場合も 'ready' */
  userDocStatus: LoadStatus;
  /** currentTeamId の所属者の購読 */
  membersStatus: LoadStatus;

  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  _setUser: (user: FirebaseUser | null) => void;
  _setTeam: (team: Team | null) => void;
  _setMembers: (members: TeamMember[]) => void;
  _setLoading: (loading: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  currentUser: null,
  currentTeamId: null,
  teamIds: [],
  currentTeam: null,
  members: [],
  loading: true,
  idToken: null,
  googleCalendarExports: {},
  theme: null,
  userDocStatus: 'loading',
  membersStatus: 'loading',

  signIn: async () => {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  },

  signOut: async () => {
    await firebaseSignOut(auth);
    set({
      currentUser: null,
      currentTeamId: null,
      teamIds: [],
      currentTeam: null,
      members: [],
      idToken: null,
      googleCalendarExports: {},
      theme: null,
      userDocStatus: 'loading',
      membersStatus: 'loading',
    });
  },

  _setUser: (user) => set({ currentUser: user }),
  _setTeam: (team) => set({ currentTeam: team }),
  _setMembers: (members) => set({ members }),
  _setLoading: (loading) => set({ loading }),
}));

// 各種購読のアンサブスクライバーを保持
let unsubUser: (() => void) | null = null;
let unsubTeam: (() => void) | null = null;
let unsubMembers: (() => void) | null = null;

function subscribeTeamData(teamId: string) {
  unsubTeam = subscribeTeam(teamId, (team) => useAuthStore.setState({ currentTeam: team }));
  unsubMembers = subscribeMembers(
    teamId,
    // 所属者は自分を含むので 1 人以上いる。0 人はオフラインで読めていないときのキャッシュの結果
    (members) =>
      useAuthStore.setState({ members, membersStatus: members.length > 0 ? 'ready' : 'error' }),
    (err) => {
      console.error('所属者の購読エラー:', err);
      useAuthStore.setState({ membersStatus: 'error' });
    }
  );
}

function unsubscribeTeamData() {
  unsubTeam?.();
  unsubMembers?.();
  unsubTeam = null;
  unsubMembers = null;
}

/**
 * チームから退出する。
 * 退出でメンバーから外れると旧チームの購読はルールで拒否される。users/{uid} の currentTeamId 変化を
 * 待って解除すると間に合わないため、アクティブチームの退出では Callable を呼ぶ前に購読を解除する。
 * 失敗したら同じチームを購読し直す。表示中の currentTeam・members は購読し直すまで残す。
 */
export async function leaveTeam(teamId: string): Promise<void> {
  const isActive = useAuthStore.getState().currentTeamId === teamId;
  if (isActive) unsubscribeTeamData();
  try {
    await leaveSpecificTeam({ teamId });
  } catch (err) {
    if (isActive && useAuthStore.getState().currentTeamId === teamId && !unsubTeam) {
      subscribeTeamData(teamId);
    }
    throw err;
  }
}

/** IDトークンの自動リフレッシュ（セッション維持） */
async function syncIdToken(user: FirebaseUser | null) {
  if (user) {
    const token = await user.getIdToken();
    useAuthStore.setState({ idToken: token });
  } else {
    useAuthStore.setState({ idToken: null });
  }
}

/** ログイン状態の変化に合わせて、ユーザー・チームの購読を張り替える。async は例外を rejection として出すため */
async function syncAuthUser(user: FirebaseUser | null) {
  if (user) {
    useAuthStore.setState({ currentUser: user, loading: false, userDocStatus: 'loading' });

    // 古いユーザードキュメント購読を解除して再設定
    unsubUser?.();

    // users/{uid} をリアルタイム購読 → currentTeamId / teamIds の変化に追従
    unsubUser = subscribeUserDoc(
      user.uid,
      (data, fromCache) => {
        // ドキュメントが無いときは、state を変えずに購読の状態だけを残す
        if (!data) {
          useAuthStore.setState({ userDocStatus: fromCache ? 'error' : 'ready' });
          return;
        }
        const newTeamId = data.currentTeamId as string | null;
        const newTeamIds = (data.teamIds as string[] | undefined) ?? (newTeamId ? [newTeamId] : []);
        const prev = useAuthStore.getState().currentTeamId;

        useAuthStore.setState({
          currentTeamId: newTeamId,
          teamIds: newTeamIds,
          googleCalendarExports: parseGoogleCalendarExports(data.googleCalendarExports),
          theme: parseThemePreference(data.theme),
          userDocStatus: 'ready',
          // currentTeamId と同時に戻さないと、前のチームの所属者が「読み込み済み」に見える
          ...(newTeamId !== prev && { membersStatus: 'loading' as const }),
        });

        if (newTeamId !== prev) {
          unsubscribeTeamData();

          if (newTeamId) {
            subscribeTeamData(newTeamId);
          } else {
            useAuthStore.setState({ currentTeam: null, members: [] });
          }
        }
      },
      (err) => {
        console.error('ユーザー情報の購読エラー:', err);
        useAuthStore.setState({ userDocStatus: 'error' });
      }
    );
  } else {
    unsubUser?.();
    unsubUser = null;
    unsubscribeTeamData();
    useGoogleCalendarExportStore.getState().reset();
    useAuthStore.setState({
      currentUser: null,
      currentTeamId: null,
      teamIds: [],
      currentTeam: null,
      members: [],
      googleCalendarExports: {},
      theme: null,
      userDocStatus: 'loading',
      membersStatus: 'loading',
      loading: false,
    });
  }
}

/** アプリ起動時に一度だけ呼ぶ認証リスナーの初期化 */
export function initAuthListener() {
  // リスナーは戻り値を待たない。失敗は未処理の rejection として Sentry・コンソールに出る
  onIdTokenChanged(auth, (user) => void syncIdToken(user));
  return onAuthStateChanged(auth, (user) => void syncAuthUser(user));
}
