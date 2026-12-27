# 0048: Closing Discord threads

**Status:** Accepted. Extends [0047](0047-discord-threads-on-requests.md).

## Context

A thread started for one piece of work stays in the active list after its final answer until Discord's inactivity timer archives it.

## Decision

`bot_send` takes an optional Discord-only `close: true`. It publishes as usual, registers the outcome, then archives the thread once. It never locks or deletes. The destination must already be authorized and a fresh read must name the bot as the thread's owner, or the call is rejected before anything is written. Discord lets a thread's creator archive it with **Send Messages in Threads**, so no permission is added.

Archiving is not a publication. It is reversible, repeating it has no additional effect and a new message undoes it, so it has no durable intent or persisted field. It is attempted only after this call confirms its post, under the same authority fence, and is not automatically retried or repeated for a replayed tool call. An archive failure is reported as `published` with `closed: false`, so the caller does not repost.

There is no close-only call: closing accompanies a final message, which keeps one send tool with one recorded post.

Other providers get no equivalent: Slack threads have no archived state, Pi Bots creates no Telegram forum topics and closing one restricts members, and closing a GitHub issue or pull request changes the work item.

## Consequences

A process that stops between the post and the archive leaves the thread open with no record of the request to close it. Closing again takes another message with `close: true`. A receipt reaction still pending when a thread is archived fails.

## Current contract

[Discord: closing threads](../discord.md#closing-threads).
