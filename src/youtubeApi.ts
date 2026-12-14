// 유튜브 검색·영상 정보 조회
//
// 1순위: 자체 서버(/api/...)  — npm run dev / 서버 배포 환경
// 2순위: 브라우저에서 YouTube Data API 직접 호출 — GitHub Pages처럼 서버가 없는 환경
//        키는 코드에 넣지 않고, 빌드할 때 VITE_YOUTUBE_API_KEY 환경 변수(GitHub Actions 비밀값)로 주입합니다.
//        브라우저용 키는 배포된 JS에서 보이므로, Google Cloud 콘솔에서 반드시 HTTP 리퍼러(사이트 주소) 제한을 거세요.

export interface SearchItem {
  id: string;
  title: string;
  channelTitle: string;
  thumbnail: string;
}

export interface VideoMetaResult {
  title: string;
  channelTitle: string;
  thumbnail: string;
  duration: number;
  isFallback?: boolean;
}

const CLIENT_KEY: string = ((import.meta as any).env?.VITE_YOUTUBE_API_KEY as string) || "";

export const NO_SERVER_NO_KEY_MESSAGE =
  "이 사이트에는 검색 서버가 없고 유튜브 API 키도 설정되지 않아 검색할 수 없습니다. " +
  "영상 주소를 위 입력창에 직접 붙여 넣어 주세요. (관리자: GitHub 저장소 Secrets에 YOUTUBE_API_KEY를 등록하면 검색이 켜집니다)";

// 서버가 없는 환경(GitHub Pages)에서는 /api 요청에 HTML 404 페이지가 돌아오므로, JSON 응답일 때만 서버 응답으로 인정
class ServerUnavailableError extends Error {}

async function fetchServerJson(url: string): Promise<{ ok: boolean; status: number; data: any }> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new ServerUnavailableError("network");
  }
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new ServerUnavailableError(`non-json ${res.status}`);
  }
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseIsoDuration(iso: string): number {
  const m = (iso || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return parseInt(m[1] || "0", 10) * 3600 + parseInt(m[2] || "0", 10) * 60 + parseInt(m[3] || "0", 10);
}

async function googleApi(path: string, params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams({ ...params, key: CLIENT_KEY }).toString();
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${qs}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data?.error?.errors?.[0]?.reason || data?.error?.message || res.status;
    if (reason === "quotaExceeded") throw new Error("유튜브 API 일일 사용량을 초과했습니다. 내일 다시 시도해 주세요.");
    throw new Error(`유튜브 API 호출에 실패했습니다 (${reason}).`);
  }
  return data;
}

export async function searchYouTube(query: string): Promise<SearchItem[]> {
  try {
    const { ok, data } = await fetchServerJson(`/api/youtube-search?q=${encodeURIComponent(query)}`);
    // 서버는 있는데 키가 없는 경우(503) 등은 브라우저 키가 있으면 그쪽으로 재시도
    if (ok) return data.items || [];
    if (!CLIENT_KEY) throw new Error(data?.error || "유튜브 검색 API 호출에 실패했습니다.");
  } catch (e) {
    if (!(e instanceof ServerUnavailableError)) throw e;
    if (!CLIENT_KEY) throw new Error(NO_SERVER_NO_KEY_MESSAGE);
  }

  const data = await googleApi("search", {
    part: "snippet",
    type: "video",
    q: query,
    maxResults: "10",
  });
  return (data.items || [])
    .map((item: any) => ({
      id: item.id?.videoId || "",
      title: decodeEntities(item.snippet?.title || "Unknown Title"),
      channelTitle: item.snippet?.channelTitle || "YouTube Channel",
      thumbnail: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url || "",
    }))
    .filter((item: SearchItem) => item.id !== "");
}

// 영상 정보: 실패 시 예외를 던지며, 호출 측은 플레이어에서 읽은 제목·길이로 대신 채웁니다.
export async function fetchVideoMeta(videoId: string): Promise<VideoMetaResult> {
  try {
    const { ok, data } = await fetchServerJson(`/api/youtube-meta?videoId=${encodeURIComponent(videoId)}`);
    if (ok && !data.isFallback) return data;
    if (!CLIENT_KEY) {
      if (ok) return data; // 서버의 임시값이라도 사용
      throw new Error(data?.error || "영상 정보를 가져오지 못했습니다.");
    }
  } catch (e) {
    if (!(e instanceof ServerUnavailableError)) throw e;
    if (!CLIENT_KEY) throw new Error("no server and no client key");
  }

  const data = await googleApi("videos", { part: "snippet,contentDetails", id: videoId });
  const item = data.items?.[0];
  if (!item) throw new Error("영상을 찾을 수 없거나 비공개 영상입니다.");
  const img = item.snippet?.thumbnails?.high || item.snippet?.thumbnails?.medium || item.snippet?.thumbnails?.default;
  return {
    title: item.snippet?.title || "YouTube Video",
    channelTitle: item.snippet?.channelTitle || "YouTube Channel",
    thumbnail: img?.url || `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
    duration: parseIsoDuration(item.contentDetails?.duration || "") || 0,
  };
}

// 서버 전용 기능(자막, AI 분석) 요청 시, 서버가 없으면 알아보기 쉬운 메시지로 바꿔 줌
export async function postOrGetServerJson(url: string, init?: RequestInit): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new Error("서버에 연결할 수 없습니다.");
  }
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error("이 기능은 서버가 필요해 GitHub Pages 버전에서는 사용할 수 없습니다. (npm run dev 또는 서버 배포 환경에서 사용)");
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || "서버 요청에 실패했습니다.");
  return data;
}
