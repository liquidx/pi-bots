import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DiscordAccounts, discordConfig } from "../extensions/discord/accounts.ts";
import { DiscordClient, DiscordError } from "../extensions/discord/discord.ts";
import { discordButtonId, resolveDiscordDestination, type DiscordGrant, type DiscordRecord } from "../extensions/discord/model.ts";
import { DiscordRuntime } from "../extensions/discord/runtime.ts";
import { Inbox } from "../extensions/core/inbox.ts";
import { replyTransaction } from "../extensions/core/publication.ts";
import { SessionCoordinator, type SessionRuntime } from "../extensions/core/session.ts";

const bot = { id: "10", username: "test", bot: true };
const application = { id: "11", bot, flags: 1 << 19 };
const author = { id: "12" };
const message = { type: 0, id: "31", channel_id: "20", author, mentions: [], content: "hello", attachments: [] };
const channel = { type: 1, id: "20", recipients: [author] };
const secrets = "fixture_secret";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const dmGrants: DiscordGrant[] = [{ channelId: "20", mode: "all" }];
async function fixture(t: TestContext, { writesEnabled = true, activityEnabled = true, channels = dmGrants } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "discord-runtime-"));
  const file = join(dir, "session.jsonl");
  const id = "a";
  const accounts = new DiscordAccounts(dir);
  const verify = async () => ({ user: bot, application });
  await accounts.importToken("fixture", verify);
  const snapshot = await accounts.claimBinding(accounts.bindingSnapshot(bot.id), { sessionId: id, sessionFile: file }, {
    operatorId: author.id, senderIds: [], channels, writesEnabled,
    uploadsEnabled: false, activityEnabled,
  });
  const inbox = new Inbox(dir, id, file);
  const ctx = { cwd: dir, sessionManager: { getSessionId: () => id, getSessionFile: () => file } } as ExtensionContext;
  const coordinator = new SessionCoordinator({} as never, () => dir, () => { throw new Error(); });
  t.mock.method(coordinator, "status", () => {});
  const b: SessionRuntime = { id, file, ctx, inbox, coordinator, life: new AbortController(), holds: new Map(),
    blocked: false, telegram: {}, working: false, github: {} as never };
  coordinator.current = b;
  const config = discordConfig(snapshot);
  assert.ok(await coordinator.commit(b, { ...coordinator.sessionHistory(b), discord: { active: true, config } }));
  t.mock.method(DiscordClient.prototype, "request", async (_: string, path: string) => {
    if (path === "/users/@me") return bot;
    if (path === "/applications/@me") return application;
    throw new Error("Unexpected verification");
  });
  let gateway!: Parameters<DiscordClient["gateway"]>[0];
  const presence: string[] = [];
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const events = { wake: deferred<void>(), callback: deferred<void>(),
    beforeSubmit: async () => {}, request: async (_path: string, _method?: string): Promise<unknown> => channel };
  const runtime = new DiscordRuntime(b, { accounts, changed() {}, wakeDelivery() { events.wake.resolve(); }, client: () => ({
    async gateway(options) {
      gateway = options;
      return { async stop() {}, presence(state) { presence.push(state); } };
    },
    async request(method, path, options) {
      options.fence();
      calls.push(method + " " + path);
      if (path.startsWith("/interactions/")) { bodies.push(options.body); events.callback.resolve(); return; }
      if (path.startsWith("/webhooks/")) bodies.push(options.body);
      if (path.endsWith("/threads")) {
        assert.ok(Object.values((await inbox.peekState())!.replies).some(r => r.status === "publishing"));
        bodies.push(options.body);
      }
      if (path.endsWith("/messages")) {
        assert.ok(Object.values((await inbox.peekState())!.replies).some(r => r.status === "publishing"));
        await events.beforeSubmit();
        options.fence();
        bodies.push(JSON.parse(options.prepared!.bytes.toString()));
      }
      if (method === "PATCH") {
        assert.ok(!Object.values((await inbox.peekState())!.replies).some(r => r.status === "publishing"));
        bodies.push(options.body);
      }
      return events.request(path, method);
    },
  }) });
  b.discord = runtime;
  t.after(async () => { await runtime.stop(); await b.writer?.close(); await rm(dir, { recursive: true, force: true }); });
  await runtime.start();
  const dispatch = (t: string, d: unknown, s = 1, sessionId = "session") => gateway.dispatch({ t, d, s, sessionId });
  dispatch("READY", { user: bot, application, session_id: "session" });
  assert.equal(runtime.status().ready, true);
  assert.deepEqual(runtime.status().identity, { botId: bot.id, username: bot.username });
  const publish = () => runtime.publish(replyTransaction(coordinator, ctx, "call", "discord"), ctx, "call",
    { destination: "discord:10:20", body: "Choose", buttons: [["Yes"]] });
  return { runtime, b, accounts, inbox, config, events, calls, bodies, dispatch, gateway, presence, publish };
}

test("durable publication, independent button acknowledgement during acquisition and replay deduplication", async t => {
  const { runtime, b, inbox, events, calls, bodies, dispatch, gateway, publish } = await fixture(t);
  events.request = async path => path.endsWith("/messages") ? { id: "32", channel_id: "20", author: bot } : channel;
  assert.equal((await publish()).structuredContent.status, "published");
  assert.equal((await publish()).structuredContent.status, "published");
  assert.equal(calls.filter(c => c.endsWith("/messages")).length, 1);
  const reply = b.state!.replies.call;
  assert.ok(reply.provider === "discord" && reply.status === "published");
  const started = deferred<void>();
  const response = deferred<Response>();
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    started.resolve();
    return response.promise;
  });
  const incoming = { ...message, attachments: [
    { id: "41", filename: "../one.txt", size: 2, url: "https://cdn.discordapp.com/attachments/20/41/one.txt?secret" },
    { id: "42", filename: "two.txt", size: 3, url: "https://invalid.example/two.txt" },
  ] };
  dispatch("MESSAGE_CREATE", incoming);
  await started.promise;
  gateway.closed(1006);
  dispatch("MESSAGE_CREATE", incoming);
  dispatch("RESUMED", {});
  const interaction = { type: 3, id: "51", application_id: "11", channel_id: "20", user: author, token: secrets,
    message: { id: "32", channel_id: "20", author: bot }, authorizing_integration_owners: { 0: "0" },
    data: { component_type: 2, custom_id: discordButtonId(reply, 0, 0) } };
  dispatch("INTERACTION_CREATE", interaction);
  dispatch("INTERACTION_CREATE", interaction);
  await events.callback.promise;
  assert.deepEqual(bodies.slice(1), [{ type: 6 }]);
  assert.equal(Object.keys(b.state!.messages).length, 0);
  response.resolve(new Response("ok"));
  await events.wake.promise;
  events.wake = deferred<void>();
  await events.wake.promise;
  dispatch("INTERACTION_CREATE", interaction);
  dispatch("INTERACTION_CREATE", { ...interaction, id: "52", user: { id: "19" } });
  assert.equal((bodies.at(-1) as { type: number }).type, 4);
  const state = (await inbox.peekState())!;
  assert.doesNotMatch(JSON.stringify([state, runtime.status()]), /fixture_secret|cdn.discordapp|[?]secret/);
  assert.equal(Object.keys(state.messages).length, 2);
  const source = state.messages["discord:10:message:31"].source;
  assert.ok(source.provider === "discord" && source.kind === "message");
  assert.deepEqual(source.attachments?.map(a => a.status), ["available", "unavailable"]);
  const selection = state.messages["discord:10:interaction:51"];
  assert.equal(await inbox.readArtifact(selection), "Yes");
  assert.equal(await inbox.readReference(selection), "Choose");
});

test("reactions retain transition and session; confirmed receipt permits eyes, not contextual typing", async t => {
  const { runtime, b, events, calls, dispatch, gateway, presence } = await fixture(t);
  b.working = true;
  runtime.reconcileActivity();
  runtime.reconcileActivity();
  assert.deepEqual(presence, ["online", "working"]);
  assert.equal(presence.at(-1), "working");
  dispatch("MESSAGE_CREATE", message);
  await events.wake.promise;
  const original = Object.values(b.state!.messages)[0] as DiscordRecord;
  assert.ok(!calls.some(path => path.includes("typing") || path.includes("reactions")));
  const record: DiscordRecord = { ...original, status: "delivered", deliveredAt: new Date().toISOString(), feedback: { status: "pending" } };
  await b.coordinator.patchRecord(b, record);
  const committed = deferred<void>();
  const patch = b.coordinator.patchRecord.bind(b.coordinator);
  t.mock.method(b.coordinator, "patchRecord", async (_: unknown, r: DiscordRecord) => {
    const result = await patch(b, r); committed.resolve(); return result;
  });
  runtime.wakeFeedback();
  await committed.promise;
  assert.ok(calls.includes("PUT /channels/20/messages/31/reactions/%F0%9F%91%80/@me"));
  const reaction = { channel_id: "20", message_id: "31", user_id: author.id, emoji: { id: null, name: "🎯" } };
  dispatch("MESSAGE_REACTION_ADD", { ...reaction, user_id: bot.id }, 3);
  for (const [sequence, type] of [[4, "ADD"], [5, "REMOVE"], [6, "ADD"]] as const) {
    events.wake = deferred<void>();
    dispatch("MESSAGE_REACTION_" + type, reaction, sequence);
    await events.wake.promise;
    dispatch("MESSAGE_REACTION_" + type, reaction, sequence);
  }
  gateway.closed(1006);
  dispatch("READY", { user: bot, application, session_id: "other" }, 1, "other");
  events.wake = deferred<void>();
  dispatch("MESSAGE_REACTION_ADD", reaction, 6, "other");
  await events.wake.promise;
  assert.deepEqual(presence, ["online", "working", "working"]);
  b.working = false;
  runtime.reconcileActivity();
  assert.equal(presence.at(-1), "online");
  assert.ok(!calls.some(path => path.endsWith("/typing")));
  assert.match(runtime.status().coverage, /could not resume/);
  assert.equal(Object.keys(b.state!.messages).length, 5);
});

for (const activityEnabled of [true, false]) test("Discord reconnect uses the current session bit with writes off (activity " + activityEnabled + ")", async t => {
  const { runtime, b, dispatch, gateway, presence, calls } = await fixture(t, { writesEnabled: false, activityEnabled });
  gateway.closed(1006);
  b.working = true;
  runtime.reconcileActivity();
  assert.deepEqual(presence, ["online"]);
  dispatch("RESUMED", {}, 2);
  assert.equal(presence.at(-1), activityEnabled ? "working" : "online");
  b.working = false;
  runtime.reconcileActivity();
  assert.equal(presence.at(-1), "online");
  await runtime.stop();
  b.working = true;
  runtime.reconcileActivity();
  assert.equal(presence.at(-1), "online");
  assert.deepEqual(calls, []);
});

test("stale captured policy cannot admit after native access resolves; shutdown releases the account lock", async t => {
  const { runtime, b, events, dispatch, accounts, config } = await fixture(t);
  const pending = deferred<unknown>();
  const started = deferred<void>();
  events.request = () => { started.resolve(); return pending.promise; };
  dispatch("MESSAGE_CREATE", message);
  await started.promise;
  await accounts.savePolicy(accounts.bindingSnapshot(bot.id), { ...accounts.bindingSnapshot(bot.id).configuration.policy!, senderIds: ["99"] });
  assert.equal(runtime.live(), false);
  pending.resolve(channel);
  await runtime.stop();
  assert.equal(accounts.bindingSnapshot(config.botId).lock, undefined);
  assert.deepEqual(b.state!.messages, {});
});

test("lost create response registers uncertainty and never resends", async t => {
  const { events, publish, calls, inbox } = await fixture(t);
  events.request = async path => { if (path.endsWith("/messages")) throw new DiscordError(true); return channel; };
  assert.equal((await publish()).structuredContent.status, "uncertain");
  assert.equal((await publish()).structuredContent.status, "uncertain");
  assert.equal(calls.filter(c => c.endsWith("/messages")).length, 1);
  assert.equal((await inbox.peekState())?.replies.call.status, "uncertain");
});

test("reassignment while waiting for submission fences a reserved write", async t => {
  const { events, accounts, publish, inbox, bodies } = await fixture(t);
  events.beforeSubmit = async () => {
    const snapshot = accounts.bindingSnapshot(bot.id);
    await accounts.claimBinding(snapshot, { sessionId: "replacement" }, snapshot.configuration.policy!);
  };
  assert.deepEqual((await publish()).structuredContent, { status: "failed", reason: "authority_changed" });
  assert.equal((await inbox.peekState())?.replies.call.status, "failed");
  assert.deepEqual(bodies, []);
});

test("backpressure stops unsafe reception and retains an actionable coverage warning", async t => {
  const { runtime, dispatch, b, accounts } = await fixture(t);
  for (let i = 0; i < 300 && runtime.live(); i++) dispatch("MESSAGE_CREATE", { ...message, id: String(100 + i) });
  assert.equal(runtime.live(), false);
  await runtime.stop();
  assert.match(runtime.status().coverage, /interrupted/);
  assert.match(runtime.status().problem!, /capacity/);
  assert.deepEqual(b.state!.messages, {});
  assert.equal(accounts.bindingSnapshot(bot.id).lock, undefined);
});

test("acknowledged button receives ephemeral failure when native access disappears", async t => {
  const { events, publish, dispatch, b, bodies } = await fixture(t);
  events.request = async path => path.endsWith("/messages") ? { id: "32", channel_id: "20", author: bot } : channel;
  await publish();
  const reply = b.state!.replies.call;
  assert.ok(reply.provider === "discord" && reply.status === "published");
  const notified = deferred<void>();
  events.request = async path => {
    if (path === "/webhooks/11/" + secrets) notified.resolve();
    else throw new DiscordError(false, 403);
  };
  dispatch("INTERACTION_CREATE", { type: 3, id: "51", application_id: "11", channel_id: "20", user: author, token: secrets,
    message: { id: "32", channel_id: "20", author: bot }, authorizing_integration_owners: { 0: "0" },
    data: { component_type: 2, custom_id: discordButtonId(reply, 0, 0) } });
  await notified.promise;
  assert.deepEqual(bodies[1], { type: 6 });
  assert.equal((bodies[2] as { flags: number }).flags, 64);
  assert.deepEqual(b.state!.messages, {});
});

const guildGrants: DiscordGrant[] = [{ channelId: "20", guildId: "90", mode: "addressed" }];
const mention = { ...message, guild_id: "90", mentions: [bot] };
const permissions = (...bits: bigint[]) => String(bits.reduce((all, bit) => all | (1n << bit), 0n));
const full = permissions(10n, 11n, 15n, 16n, 35n, 38n);

async function threadFixture(t: TestContext) {
  const f = await fixture(t, { channels: guildGrants });
  const thread = { id: "31", guild_id: "90", name: "Topic", type: 11, parent_id: "20", owner_id: bot.id,
    thread_metadata: { archived: false, locked: false } };
  const native = {
    opened: undefined as typeof thread | undefined, permissions: full,
    create: async () => { native.opened = thread; return thread as unknown; },
    post: async (id: string): Promise<unknown> => ({ id, channel_id: "31", guild_id: "90", author: bot,
      message_reference: (f.bodies.at(-1) as { message_reference?: unknown }).message_reference }),
    archive: async (): Promise<unknown> => native.opened = { ...native.opened!, thread_metadata: { archived: true, locked: false } },
  };
  let posted = 100;
  f.events.request = async (path, method) => {
    if (method === "PATCH" && path === "/channels/31") return native.archive();
    if (path === "/channels/20") return { id: "20", guild_id: "90", type: 0, name: "chat" };
    if (path === "/channels/31") {
      if (!native.opened) throw new DiscordError(false, 404);
      return native.opened;
    }
    if (path.endsWith("/permissions/member/10")) return { permissions: native.permissions };
    if (path === "/channels/20/messages/31/threads") return native.create();
    if (path === "/channels/31/messages") return native.post(String(++posted));
    throw new Error("Unexpected " + path);
  };
  const admit = async (d: unknown, s: number) => {
    f.events.wake = deferred<void>();
    f.dispatch("MESSAGE_CREATE", d, s);
    await f.events.wake.promise;
  };
  const send = (id: string, destination: string, extra: { thread?: { name: string }; buttons?: string[][]; close?: boolean } = {}) =>
    f.runtime.publish(replyTransaction(f.b.coordinator, f.b.ctx, id, "discord"), f.b.ctx, id, { destination, body: "Answer", ...extra });
  const open = (id: string) => send(id, "discord:10:20:31", { thread: { name: "Topic" } });
  const writes = () => f.calls.filter(c => c.startsWith("POST ") || c.startsWith("PATCH "));
  await admit(mention, 1);
  return { ...f, native, thread, admit, send, open, writes };
}

test("starts a thread on the request, posts inside it, and keeps the conversation there", async t => {
  const { b, inbox, events, bodies, dispatch, admit, send, writes } = await threadFixture(t);
  assert.equal((await send("early", "discord:10:31")).structuredContent.status, "failed");

  const first = await send("open", "discord:10:20:31", { thread: { name: "Topic" }, buttons: [["Yes"]] });
  assert.deepEqual(first.structuredContent, { status: "published", reference: "discord:10:31:101", registered: true, thread: "discord:10:31" });
  assert.match(first.content[0].text, /Thread: discord:10:31/);
  assert.deepEqual(writes(), ["POST /channels/20/messages/31/threads", "POST /channels/31/messages"]);
  assert.deepEqual(bodies[0], { name: "Topic" });
  assert.equal((bodies[1] as { message_reference?: unknown }).message_reference, undefined);
  assert.equal((await send("open", "discord:10:20:31", { thread: { name: "Topic" }, buttons: [["Yes"]] })).structuredContent.status, "published");
  assert.equal(writes().length, 2);

  assert.equal((await send("update", "discord:10:31")).structuredContent.status, "published");
  assert.equal((await send("reply", "discord:10:31:101")).structuredContent.status, "published");

  const reply = b.state!.replies.open;
  assert.ok(reply.provider === "discord" && reply.status === "published");
  events.wake = deferred<void>();
  dispatch("INTERACTION_CREATE", { type: 3, id: "51", application_id: "11", channel_id: "31", guild_id: "90", member: { user: author },
    token: secrets, message: { id: "101", channel_id: "31", author: bot }, authorizing_integration_owners: { 0: "90" },
    data: { component_type: 2, custom_id: discordButtonId(reply, 0, 0) } }, 2);
  await events.wake.promise;

  const inThread = { ...mention, channel_id: "31", mentions: [] };
  dispatch("MESSAGE_CREATE", { ...inThread, id: "61", content: "unaddressed chatter" }, 3);
  await admit({ ...inThread, id: "62", type: 19, message_reference: { message_id: "101", channel_id: "31", guild_id: "90" },
    referenced_message: { id: "101", channel_id: "31", author: bot, content: "Answer", attachments: [] } }, 4);
  await admit({ ...inThread, id: "63", mentions: [bot] }, 5);
  const state = (await inbox.peekState())!;
  assert.deepEqual(Object.keys(state.messages).sort(), ["31", "62", "63"].map(id => "discord:10:message:" + id)
    .concat("discord:10:interaction:51").sort());
  const source = state.messages["discord:10:message:62"].source;
  assert.ok(source.provider === "discord" && source.publicParentId === "20");

  assert.ok(resolveDiscordDestination(state, "discord:10:31"));
  const revoked = { ...state, discord: { ...state.discord!, config: { ...state.discord!.config, channels: [] } } };
  for (const destination of ["discord:10:31", "discord:10:31:101", "discord:10:31:62"]) {
    assert.equal(resolveDiscordDestination(revoked, destination), undefined);
  }
});

test("thread refusals write nothing to Discord", async t => {
  const { native, thread, send, open, writes, inbox } = await threadFixture(t);
  for (const destination of ["discord:10:20", "discord:10:20:99", "discord:10:21:31"]) {
    assert.equal((await send(destination, destination, { thread: { name: "Topic" } })).structuredContent.status, "failed");
  }
  native.permissions = permissions(10n, 11n, 15n, 16n, 38n);
  const unpermitted = await open("unpermitted");
  assert.match(unpermitted.content[0].text, /Create Public Threads/);
  native.permissions = full;
  native.opened = { ...thread, owner_id: author.id };
  const foreign = await open("foreign");
  assert.match(foreign.content[0].text, /already exists/);
  assert.deepEqual(foreign.structuredContent, { status: "failed", reason: "destination_rejected" });
  native.opened = { ...thread, thread_metadata: { archived: false, locked: true } };
  assert.match((await open("locked")).content[0].text, /locked/);
  assert.deepEqual(writes(), []);
  assert.deepEqual((await inbox.peekState())!.replies, {});
});

test("an existing thread owned by the bot is reused without creating another", async t => {
  const { native, thread, open, writes } = await threadFixture(t);
  native.opened = thread;
  // Starting permission is irrelevant once the thread exists.
  native.permissions = permissions(10n, 16n, 38n);
  assert.equal((await open("resume")).structuredContent.status, "published");
  assert.deepEqual(writes(), ["POST /channels/31/messages"]);
});

for (const uncertain of [false, true]) test("thread creation " + (uncertain ? "with a lost response" : "rejected by Discord") +
  " posts nothing and is not resent", async t => {
  const { native, open, send, writes, inbox } = await threadFixture(t);
  native.create = async () => { throw new DiscordError(uncertain, uncertain ? undefined : 403); };
  const result = await open("open");
  assert.equal(result.structuredContent.status, uncertain ? "uncertain" : "failed");
  assert.match(result.content[0].text, uncertain ? /may have been started; no message was posted/ : /No thread was started/);
  assert.equal((await open("open")).structuredContent.status, uncertain ? "uncertain" : "failed");
  assert.deepEqual(writes(), ["POST /channels/20/messages/31/threads"]);
  assert.equal((await inbox.peekState())!.replies.open.status, uncertain ? "uncertain" : "failed");
  assert.equal((await send("later", "discord:10:31")).structuredContent.status, "failed");
});

for (const uncertain of [false, true]) test("a " + (uncertain ? "lost" : "rejected") +
  " post after thread creation is recoverable only by a deliberate new call", async t => {
  const { native, open, send, writes } = await threadFixture(t);
  const post = native.post;
  native.post = async () => { throw new DiscordError(uncertain, uncertain ? undefined : 403); };
  const result = await open("open");
  assert.equal(result.structuredContent.status, uncertain ? "uncertain" : "failed");
  assert.match(result.content[0].text, /The thread discord:10:31 exists/);
  await open("open");
  assert.deepEqual(writes(), ["POST /channels/20/messages/31/threads", "POST /channels/31/messages"]);
  assert.equal((await send("direct", "discord:10:31")).structuredContent.status, "failed");
  native.post = post;
  assert.equal((await open("again")).structuredContent.status, "published");
  assert.deepEqual(writes().slice(2), ["POST /channels/31/messages"]);
  assert.equal((await send("update", "discord:10:31")).structuredContent.status, "published");
});

test("standalone thread authority requires Discord to still name the bot as owner", async t => {
  const { native, thread, open, send, writes } = await threadFixture(t);
  assert.equal((await open("open")).structuredContent.status, "published");
  native.opened = { ...thread, owner_id: author.id };
  assert.deepEqual((await send("update", "discord:10:31")).structuredContent, { status: "failed", reason: "destination_rejected" });
  assert.equal(writes().length, 2);
});

test("close posts the final message, then archives; the thread stays usable", async t => {
  const { native, open, send, admit, writes, bodies, inbox } = await threadFixture(t);
  await open("open");
  const done = await send("done", "discord:10:31", { close: true });
  assert.deepEqual(done.structuredContent, { status: "published", reference: "discord:10:31:102", registered: true, closed: true });
  assert.equal(done.isError, false);
  assert.match(done.content[0].text, /^Published: discord:10:31:102\. The thread is closed/);
  assert.deepEqual(writes().slice(2), ["POST /channels/31/messages", "PATCH /channels/31"]);
  assert.deepEqual(bodies.at(-1), { archived: true });

  const replay = await send("done", "discord:10:31", { close: true });
  assert.equal(replay.structuredContent.status, "published");
  assert.ok(!("closed" in replay.structuredContent));
  assert.match(replay.content[0].text, /Closing was not repeated/);
  assert.equal(writes().length, 4);

  assert.equal((await send("later", "discord:10:31")).structuredContent.status, "published");
  native.opened = { ...native.opened!, thread_metadata: { archived: true, locked: false } };
  await admit({ ...mention, id: "62", channel_id: "31" }, 2);
  assert.ok((await inbox.peekState())!.messages["discord:10:message:62"]);
  assert.equal((await send("answer", "discord:10:31:62", { close: true })).structuredContent.status, "published");
  assert.equal(writes().at(-1), "PATCH /channels/31");
});

test("close can accompany the post that starts the thread", async t => {
  const { send, writes } = await threadFixture(t);
  const result = await send("open", "discord:10:20:31", { thread: { name: "Topic" }, close: true });
  assert.deepEqual(result.structuredContent,
    { status: "published", reference: "discord:10:31:101", registered: true, thread: "discord:10:31", closed: true });
  assert.deepEqual(writes(), ["POST /channels/20/messages/31/threads", "POST /channels/31/messages", "PATCH /channels/31"]);
});

for (const [outcome, pattern] of [
  ["rejected", /thread was not closed.*do not resend/],
  ["lost", /unconfirmed.*do not resend/],
  ["ignored", /unconfirmed.*do not resend/],
] as const) test("archive " + outcome + ": the message stays published and is not resent", async t => {
  const { native, open, send, writes, inbox } = await threadFixture(t);
  await open("open");
  native.archive = async () => {
    if (outcome === "ignored") return native.opened;
    throw new DiscordError(outcome === "lost", outcome === "lost" ? undefined : 403);
  };
  const result = await send("done", "discord:10:31", { close: true });
  assert.deepEqual(result.structuredContent,
    { status: "published", reference: "discord:10:31:102", registered: true, closed: false });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, pattern);
  assert.equal((await inbox.peekState())!.replies.done.status, "published");
  await send("done", "discord:10:31", { close: true });
  assert.deepEqual(writes().slice(2), ["POST /channels/31/messages", "PATCH /channels/31"]);
});

for (const uncertain of [false, true]) test("a " + (uncertain ? "lost" : "rejected") + " final post leaves the thread open", async t => {
  const { native, open, send, writes } = await threadFixture(t);
  await open("open");
  native.post = async () => { throw new DiscordError(uncertain, uncertain ? undefined : 403); };
  const result = await send("done", "discord:10:31", { close: true });
  assert.equal(result.structuredContent.status, uncertain ? "uncertain" : "failed");
  assert.match(result.content[0].text, /The thread was not closed/);
  assert.ok(!writes().some(c => c.startsWith("PATCH ")));
});

test("close is refused outside a thread the bot started, before anything is written", async t => {
  const { native, thread, admit, send, writes, inbox } = await threadFixture(t);
  native.opened = { ...thread, owner_id: author.id };
  await admit({ ...mention, id: "62", channel_id: "31" }, 2);
  for (const destination of ["discord:10:20", "discord:10:20:31", "discord:10:31:62"]) {
    const result = await send(destination, destination, { close: true });
    assert.deepEqual(result.structuredContent, { status: "failed", reason: "destination_rejected" });
    assert.match(result.content[0].text, /close needs/);
  }
  assert.deepEqual(writes(), []);
  assert.deepEqual((await inbox.peekState())!.replies, {});
});
