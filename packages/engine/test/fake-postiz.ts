type Row = Record<string, unknown>;

export interface FakePostiz {
  key: string;
  channels: Row[];
  uploads: { name: string; type: string; size: number }[];
  posts: Map<string, Row>;
  created: Row[];
  numbers: Map<string, Row[]>;
  online: boolean;
  fetchImpl: typeof fetch;
  publish: (id: unknown, url: string | null) => void;
  fail: (id: unknown, error: string) => void;
}

const API = "/api/public/v1";

export function createFakePostiz(key = "postiz-key-1"): FakePostiz {
  const fake: FakePostiz = {
    key,
    channels: [],
    uploads: [],
    posts: new Map(),
    created: [],
    numbers: new Map(),
    online: true,
    publish: (id, url) => fake.posts.set(String(id), { ...fake.posts.get(String(id)), state: "PUBLISHED", releaseURL: url }),
    fail: (id, error) => fake.posts.set(String(id), { ...fake.posts.get(String(id)), state: "ERROR", error }),
    fetchImpl: (input, init) => {
      if (!fake.online) return Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:4007"));
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = init?.method ?? "GET";
      const path = url.pathname.replace(API, "");
      const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
      if (new Headers(init?.headers).get("authorization") !== fake.key) return answer(401, { msg: "Invalid API key" });
      if (path === "/is-connected") return answer(200, { connected: true });
      if (path === "/integrations") return answer(200, fake.channels);
      if (path === "/upload" && init?.body instanceof FormData) {
        const file = init.body.get("file");
        if (!(file instanceof File)) return answer(400, { msg: "file is required" });
        fake.uploads.push({ name: file.name, type: file.type, size: file.size });
        return answer(201, { id: `media-${fake.uploads.length}`, path: `http://localhost:4007/uploads/${file.name}`, status: "ready" });
      }
      if (path === "/posts" && method === "POST") {
        const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as { date: string; posts: { integration: { id: string } }[] };
        const id = `post-${fake.created.length + 1}`;
        fake.created.push(body);
        fake.posts.set(id, { id, state: "QUEUE", publishDate: body.date, releaseURL: null, error: null, integration: { id: body.posts[0]?.integration.id } });
        return answer(201, [{ postId: id, integration: body.posts[0]?.integration.id }]);
      }
      if (path === "/posts") {
        const from = Date.parse(url.searchParams.get("startDate") ?? "");
        const to = Date.parse(url.searchParams.get("endDate") ?? "");
        const posts = [...fake.posts.values()].filter((post) => Date.parse(String(post["publishDate"])) >= from && Date.parse(String(post["publishDate"])) <= to);
        return answer(200, { posts, total: posts.length, hasMore: false });
      }
      if (path.startsWith("/posts/") && method === "DELETE") {
        const id = path.slice("/posts/".length);
        return fake.posts.delete(id) ? answer(200, { id }) : answer(404, { msg: "Not found" });
      }
      if (path.startsWith("/analytics/")) return answer(200, fake.numbers.get(path.slice("/analytics/".length)) ?? []);
      return answer(404, { msg: `No route ${method} ${path}` });
    },
  };
  return fake;
}
