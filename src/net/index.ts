import type { Gate, Options } from "./gate.ts";
import { requests, type HttpAsk } from "./http.ts";
import { lines, type On, type Say } from "./lines.ts";

export type { Gate } from "./gate.ts";
export type { HttpAsk, HttpReply } from "./http.ts";
export type { Joined, On, Say } from "./lines.ts";
type Network = ReturnType<typeof openNet>;
export type Net = Omit<Network,"revoke"> & Partial<Pick<Network,"revoke">>;

export function openNet(options: Options = {}) {
  const sockets = lines(options), sites = requests(options);
  let closed = false;
  return {
    async http(gate: Gate, ask: HttpAsk) {
      if (closed) throw Error("连接层已关闭，请重新打开");
      return sites.http(gate, ask);
    },
    join(gate: Gate, say: Say, on: On) {
      if (closed) throw Error("连接层已关闭，请重新打开");
      return sockets.join(gate, say, on);
    },
    revoke(name:string,host:string) {
      sockets.revoke(name,host);
      sites.revoke(name,host);
    },
    close() {
      closed = true;
      sites.close();
      sockets.close();
    }
  };
}
