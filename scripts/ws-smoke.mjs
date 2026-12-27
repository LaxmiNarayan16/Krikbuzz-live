/* Phase 8 live smoke: connect to /ws, verify replay + live ball events. */
import { WebSocket } from "ws";

const url = "ws://localhost:4000/ws?matchId=demo&since=0";
const ws = new WebSocket(url);
const events = [];
const started = Date.now();

ws.on("open", () => console.log("[smoke] connected"));
ws.on("message", (data) => {
  const event = JSON.parse(String(data));
  events.push(event);
  console.log(`[smoke] +${((Date.now() - started) / 1000).toFixed(1)}s`, JSON.stringify(event));
});
ws.on("close", (code, reason) => {
  console.log(`[smoke] closed code=${code} reason=${reason}`);
});
ws.on("error", (error) => console.log("[smoke] error", error.message));

setTimeout(() => {
  const balls = events.filter((e) => e.type === "ball");
  const seqs = balls.map((e) => e.seq);
  const ascending = seqs.every((seq, i) => i === 0 || seq > seqs[i - 1]);
  console.log(`[smoke] total=${events.length} balls=${balls.length} ascending=${ascending}`);
  console.log(`[smoke] seq range: ${seqs[0]}..${seqs.at(-1)}`);
  const ok = events.length > 0 && ascending;
  console.log(ok ? "[smoke] PASS" : "[smoke] FAIL");
  ws.close();
  process.exit(ok ? 0 : 1);
}, 8000);
