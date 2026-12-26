// Exercise real Chrome via a private DevTools pipe. No listening debug port.
import {spawn} from "node:child_process";

export function launch(binary, profile) {
    const browser = spawn(binary, ["--headless", "--no-first-run", "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        "--user-data-dir=" + profile, "--remote-debugging-pipe"],
        {stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"]});
    let buffer = "", id = 0;
    const pending = new Map();
    browser.stdio[4].setEncoding("utf8").on("data", chunk => {
        const messages = (buffer + chunk).split("\0");
        buffer = messages.pop();
        for (const msg of messages) {
            const response = JSON.parse(msg);
            if (!pending.has(response.id)) continue;
            pending.get(response.id)(response);
            pending.delete(response.id);
        }
    });
    async function send(method, params = {}, sessionId) {
        const reply = new Promise(resolve => pending.set(++id, resolve));
        browser.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + "\0");
        const {result, error} = await reply;
        if (error) throw Error("Chrome command failed: " + method);
        return result;
    }
    return {send, close:() => browser.kill()};
}
