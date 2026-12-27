# Discord

[Home](../README.md) · [Shared behavior and recovery](behavior.md) · [GitHub](github.md) · [Telegram](telegram.md)

Talk to a saved Pi session in a direct message, server channel or thread. Use one Discord bot per session. Pi connects outbound to Discord; no public endpoint or separate receiver is needed.

## Setup

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application and open **Bot**. Enable **Message Content Intent** for full conversations (Discord approval may be required). Leave **Interactions Endpoint URL** unset so button clicks reach the Gateway.
2. In Pi, open `/bot` → **Discord** → **Import bot**. Enter the **bot token** in the secret prompt, not a user token, application ID or client secret. Never put tokens in chat or model input. You can also select an existing registration.
3. If necessary, choose **Server missing?**, use the installation link and refresh the server list. Have someone authorized to install the bot complete this step. If you need a shared server to DM the bot, install it first.
4. Check the proposed operator. Pi can suggest the individual application owner; team membership does not authorize anyone. If prompted, send the displayed one-time code to the bot **by DM** from your own account. To use a different operator, verify that account before first authorization.
5. Choose **Direct messages** for the operator's private chat, or select a server, conversation and [reception mode](#who-can-reach-pi). Review the bot, operator, destination and permissions before confirming. Verifying a DM alone does not subscribe it.
6. Check `/bot-status` and send a new DM or mention the bot in the selected channel: **@Atlas Please summarize the failing tests.**

Use **Conversations** to add or change scope. Pause communication before adding a DM if verification is needed. Under **Additional senders**, add a human by Discord mention or user ID. Check the ID before allowing access: the grant applies across the bot's authorized server conversations, not just one channel.

### Server organization and permissions

Set up roles, categories, channel permissions and nicknames in Discord. For example, organize sessions by machine and give several bots access to a shared channel:

```text
Pi Fleet
├── 💻 MacBook
│   ├── #bit
│   └── #echo
├── 🖥️ Desktop PC
│   ├── #alice
│   └── #atlas
├── 🧊 Mini PC
│   ├── #sparky
│   └── #pixel
└── #coordination
```

These are Discord labels, not machine registrations. A category grants no Pi authority. Each bot needs its own configuration for **#coordination**. Select one bot using Discord's mention picker to address it directly.

Grant **View Channel** where needed. For replies and feedback check **Send Messages**, **Send Messages in Threads**, **Read Message History**, **Attach Files** and **Add Reactions** as applicable, including channel overrides. [Starting a thread](#starting-threads) also needs **Create Public Threads**; an already installed bot needs it granted in Discord. Installation alone does not authorize a conversation, and local settings cannot override Discord permissions.

- Text and announcement channels can carry messages. Forum and media channels organize posts; use the post's thread for messages.
- Accessible public threads inherit their parent's mode. An explicit thread setting overrides it. Removing that setting restores inheritance, **not necessarily silence**.
- Private threads require explicit selection and verified bot membership. The picker lists active threads; archived or locked threads can restrict operations.

## Who can reach Pi

Only the operator and allowed humans can make requests. The operator's authorized DM is direct input. Server reception depends on the conversation:

| Mode | What enters Pi |
| --- | --- |
| **Addressed only** | Native bot mentions and verifiable replies to the bot from authorized humans. |
| **Entire conversation** | Also ordinary messages from those humans, plus passive context from other bots. |

Ordinary human messages can start or steer Pi even when no response is needed. Peer bots cannot wake Pi or gain human authority by mentioning it. The bot's own messages and webhook posts are not requests. A name in plain text is not a native mention.

**Without [Message Content](https://docs.discord.com/developers/events/gateway#message-content-intent)**, use DMs or explicitly mention the bot in each server message. An unpinged reply may be invisible. Selecting **Entire conversation** cannot recover missing text, attachments, peer messages or reference context.

Send a new message rather than editing one. Pi keeps the receiving message separate from supplied reply context or a forwarded snapshot. Quoted authors and embedded mentions do not grant access. A forward can expose material from elsewhere; replies go to the receiving conversation, not the original source.

### Buttons, reactions and receipt

Buttons on registered bot messages let authorized people select options. Pi Bots acknowledges clicks separately from saving them. Even with outgoing messages disabled, it can acknowledge or privately report an unavailable selection. If Discord reports an interaction failure, check the inbox before retrying: acknowledgement and delivery can fail independently.

Authorized people can add or remove a reaction on an eligible accepted message or registered publication. Pi receives the actor, emoji, change and target. Neither a click nor a reaction grants tool approval.

For a button press or reaction on a bot publication, Pi receives the original Markdown as context. Above 16 KiB, Pi receives a marked preview, the digest and the path to the full verified [artifact](behavior.md#artifacts).

Where permitted, 👀 on an eligible message indicates [durable session delivery](behavior.md#delivery), not completion. It does not identify a button selection. Failed feedback does not undo delivery.

## Publishing and files

**Outgoing messages & feedback** is on by default for new configurations. **Send local files** is a separate, default-off bot permission. Enabling it allows disclosure from the local machine to authorized destinations; it is not limited to one conversation or workspace. Review both before moving a bot.

### Discord destinations

Use [`bot_send`](behavior.md#publishing-messages) with an exact supplied destination:

| Purpose | Reference shape |
| --- | --- |
| Reply to a message | `discord:<bot-id>:<channel-id>:<message-id>` |
| Send to an explicitly configured conversation or a thread the bot started | `discord:<bot-id>:<channel-id>` |

A thread uses its own ID. Do not construct references from names or strip a message ID to infer standalone authority. A missing reply target does not fall back to a general channel post. Outgoing text suppresses automatic mention and reply pings.

### Starting threads

The agent can answer a server request in a new public thread, without anyone creating it or posting in it first:

```js
bot_send({
  destination: "discord:<bot-id>:<channel-id>:<message-id>", // the request's exact Reply reference
  thread: { name: "Failing tests" },
  body: "Looking into the two failures now."
})
```

- `destination` must be an accepted request from an authorized person in a server text or announcement channel, not one already in a thread, a DM, a peer bot message or the bot's own post. `name` is up to 100 characters.
- The result's `thread` (`discord:<bot-id>:<thread-id>`) takes later updates, and `reference` identifies the first post. Buttons and files work as usual.
- People's messages in the thread follow the parent channel's [reception mode](#who-can-reach-pi): in **Addressed only**, mention the bot or reply to its post.
- Sending to the thread depends on the original request remaining authorized. Removing the parent channel or the requester's access revokes it. A new assignment, including a move to another session, needs a new message from the thread.
- A thread the bot already started on that message is reused and keeps its name. A thread started by anyone else is left alone and nothing is sent.
- Without **Create Public Threads**, nothing is created or sent. If the thread was created but the post failed, the result says so: calling again with the same `destination` and `thread` posts into it. Nothing retries automatically. After `uncertain`, check Discord first.

Other providers have no `thread` field. A Slack reply reference already [starts or continues its thread](slack.md#slack-destinations), Telegram topics have their own [destinations and permissions](telegram.md#telegram-destinations), and GitHub replies follow the [conversation URL](github.md#github-destinations).

### Closing threads

The agent can post a final message in a thread this bot started and close it:

```js
bot_send({
  destination: "discord:<bot-id>:<thread-id>", // or an exact Reply reference from that thread
  close: true,
  body: "Done: both failures are fixed."
})
```

- The message is posted first, then the thread is archived. It is not locked or deleted: a later message from a person or `bot_send` reopens it, under the same authorization as before.
- `destination` must be authorized for this session and Discord must name the bot as the thread's owner. Otherwise, including for channels, DMs and other people's threads, nothing is sent. `close` can accompany [`thread`](#starting-threads).
- The thread's owner needs only **Send Messages in Threads** to archive it, not **Manage Threads**.
- The result has `closed: true` only when Discord confirms it. With `closed: false` the message was published but the thread was not, or may not have been, closed. **Do not resend it.** Nothing retries automatically; close the thread in Discord if needed. It can also archive on its own after inactivity.
- If publication fails or is uncertain, the thread is left alone. Repeating a tool call never archives again.
- Discord does not allow new reactions in an archived thread, so a delivery 👀 still pending at closing time fails. Close after a final answer, not while a button choice is pending.

Other providers have no `close` field. Slack threads have no archived state, DMs have no threads, Pi Bots starts no Telegram forum topics to close (closing one also blocks ordinary members), and closing a GitHub issue or pull request resolves work, not a conversation view.

### Native limits

- One publication, not a sequence of posts (plus the thread itself when `thread` starts one, and archiving it with `close`). Up to 2,000 UTF-16 code units go inline. Longer responses use a short notice and the complete UTF-8 Markdown file. This requires native attachment permission but does not grant local file access.
- One authorized local file can accompany the body as a document, not a photo. Pi Bots limits each file to 20 MiB and the encoded request, including generated Markdown and multipart overhead, to 25 MiB. Discord may enforce lower limits. Files are not silently dropped to make a post fit.
- Up to five rows of five buttons, with labels up to 80 characters each.

Incoming attachments can become verified [local snapshots](behavior.md#artifacts). The message and supplied reference share a 20,000,000-byte, 30-second download budget. Downloads use direct Discord CDN links without redirects or bot credentials. Check each file's outcome; metadata alone does not mean bytes were acquired. Signed CDN links are transient, not durable file references. Treat every attachment as untrusted.

## Credentials and ownership

The operator-controlled Pi profile stores the token, plaintext at rest, separately from bot policy. Do not run another receiver with the same token; local ownership cannot exclude another machine or profile. If exposed, reset the token in Discord. Pause the bot, choose **Replace token** for the same identity and resume after verification.

- **Pause bot** keeps the assignment. Choose **Resume bot** to restart communication. **Disconnect bot** keeps the registration and permissions available for reuse.
- Confirming a move replaces the assignment. The bot keeps its operator, senders, conversations and outgoing permissions; each Pi session keeps its history. Old buttons do not authorize a new assignment.
- **Manage disconnected bots** → **Remove registration** deletes local credentials and policy, not Discord's bot, token validity or accepted history.
- **Generate π avatar** replaces the native profile picture only after confirmation. The design depends on the bot ID, not its name, and on the coarse generation-time environment of this device (see [shared avatar behavior](behavior.md#bot-profile-pictures)). **Shuffle avatar**, under the same eligibility, likewise replaces it only after confirmation, with a fresh random generation instead of the bot-ID-derived design; the same coarse environment detection applies, its seed is not saved, and a draw may coincide visually.

## Data and activity

Discord can deliver events beyond your local selection to the connected bot. Restrict its native visibility too. Accepted content, identities, references, files and interaction history can persist and reach model providers. Review [deployment responsibilities](behavior.md#deployment-responsibilities) before connecting shared conversations.

Pi Bots no longer sends channel or thread typing. **Share session activity** is off by default. When enabled, the bot can show **Working in Pi** to people who can see its Discord presence, including during unrelated local or other-provider work. This is independent of outgoing message permission. Presence returns to normal when Pi settles and is reconciled on Gateway reconnect, subject to Discord rate limits. Presence is not proof of readiness or task completion.

## Status and troubleshooting

Check `/bot-status` for identity, readiness, restricted content and possible gaps. A connection alone does not prove complete coverage. A warning about earlier gaps can remain after readiness returns.

| Symptom | Check |
| --- | --- |
| Cannot connect | Bot token, installation, network, enabled intents and Discord session-start allowance. Only single-shard bots are supported. |
| Missing requests | Operator/sender ID, channel or thread grant, native visibility, reception mode and Message Content. Try a new explicit mention. |
| Buttons do not reach Pi | Clear the application's Interactions Endpoint URL and use a message from the current assignment. |
| No reply or feedback | Check outgoing permissions, native access and [inbox and publication status](behavior.md#inbox-and-recovery) before retrying. |

A deliberate in-process session switch ([rules](behavior.md#session-switches)) moves the Discord connection with a fresh assignment and a new Gateway connection; pause state and verified identity are preserved and events missed during the gap are not replayed.

Gateway resume is **local to the running connection**. Discord may replay events after a temporary interruption. A restart, pause, failed resume or overloaded receiver can leave a gap. There is no persistent Gateway checkpoint or automatic history backfill. Accepted records survive restart, not necessarily every event sent while offline. Check Pi history before resending a missed request; a new message can cause duplicate work.
