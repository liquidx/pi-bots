# 0047: Discord threads on requests

**Status:** Accepted. Extends [0035](0035-publication-and-interaction.md) and [0039](0039-discord-authority-and-transport.md).

## Context

A server request could only be answered in its channel. Posting in a thread required a person to create it and write in it first, because standalone and reply destinations need explicit configuration or an accepted message.

## Decision

`bot_send` takes an optional Discord-only `thread: { name }` with the exact reply reference of an accepted human request in a text or announcement channel. It starts a public thread on that message and posts the publication inside it. There is still one tool call, one durable intent and one recorded post.

A thread started from a message has that message's ID. The post's destination is therefore known before the thread exists, and the ordinary publication record with that thread destination, matched to the accepted request with the same ID, is the evidence that this assignment posted into it. Later standalone and reply sends require that record, a request still authorized under the parent grant, and Discord naming the bot as the thread's owner. No persisted field is added, so inbox readers that predate this decision still load the records.

Thread creation and the post are separate mutations and neither is automatically repeated. A deliberate new call reuses a thread this bot owns on the message; a thread owned by anyone else is not adopted. A lost response to creation is reported `uncertain` although no message was posted.

Other providers get no equivalent field: a Slack reply already targets the thread of its message, GitHub replies follow the native conversation, and Telegram forum topics are a separate chat feature with their own rights and no topic anchored to an existing message.

## Consequences

A partial failure can leave an empty thread. A thread whose first post was never registered is not a destination until the next successful call or a message received from it. A new assignment does not inherit earlier threads. Bots installed before this change need **Create Public Threads** granted natively.

## Current contract

[Discord: starting threads](../discord.md#starting-threads).
