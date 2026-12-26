# Earnings Calendar and Call Player

A planned web app for finding earnings calls, playing recordings with a synced
transcript and following calls while they happen. Start with a company or a
watchlist, open a call from the calendar and go straight to the part you want to hear.

**Status:** Project plan. The earnings pipeline is built and currently disabled.
Build the calendar and recording experience first. Validate live behavior with
a labeled replay before the pipeline is enabled. Publish a live demo after an
authorized end-to-end run confirms that both live audio and transcript work.

## What to build

1. **Calendar and call page.** List and filter calls by date and company. Show
   calendar time in the selected timezone, fiscal period separately, and clear
   scheduled, live, ended and recording-ready states. A calendar entry does not
   imply media availability. Open details by `event_id`, with links to the
   results release, periodic report, slides and company webcast where available.
2. **Recording and Live Follow.** Reuse the dashboard's player behavior for
   play/pause, seeking, speed and elapsed time. The transcript highlights the
   current timed segment or word where available. A long speaker turn is shown in
   paragraphs (`paragraph_offsets` of the turn, Unicode code points into its
   text; generated breaks, absent = one paragraph). Clicking a timed passage
   seeks the recording. Manual scrolling can suspend follow without stopping
   audio. Re-enable follow to return to the current passage. Show slides and
   Q&A alongside the transcript when present. Where the call has an outline
   (`GET /v1/events/{event_id}/outline`: topics and question titles with times,
   AI-generated), list it beside the transcript for navigation: a click goes to
   the passage and does not load the recording. Without one, show no empty
   panel. Seek to slides only when timing
   is available and confirmed. Published recordings show a **Replay** label.
3. **Live calls.** Subscribe to `events.live` for the selected event and load the
   authorized HLS URL from the live-audio operation. Follow captions on the
   shared call clock. Offer joining live, listening from the beginning when
   available in the seekable window, and returning to the live position after
   rewinding. Make audio mode and transcript-synced mode clear. If the clock is
   missing, present text as it arrives. Keep audio usable when text pauses.
4. **From live to replay.** Show when the call ends and while the published
   transcript or recording is processing. Surface the recording when it is
   available and preserve event identity. Show missing, restricted, disabled
   and unavailable media as distinct states where the API exposes the difference.
   Leave the official webcast link accessible when available.

An optional calendar snapshot in the terminal can reuse the calendar data.
The player, transcript and Live Follow are the primary demo.

## Reference implementation

Start from the Data API Dashboard in the neighboring checkout. Extract the
smallest useful pieces and keep this app startable from the examples repository
alone.

| Area | Dashboard reference |
| --- | --- |
| Calendar | `src/routes/earnings-calendar.tsx` and `src/lib/earnings/calendar-groups.ts` |
| Event detail | `src/routes/$ticker/earnings-calls/$eventId/index.tsx` |
| Player | `src/routes/$ticker/earnings-calls/-components/player/` and `src/lib/player/` |
| Call outline | `src/lib/earnings/call-outline.ts` and `src/routes/$ticker/earnings-calls/-components/tabs/call-outline.tsx` |
| Follow and timing | `src/lib/earnings/follow-along.ts`, `src/lib/earnings/media-timing.ts`, `src/lib/player/use-follow-scroll.ts` |
| Live session | `src/routes/$ticker/earnings-calls/-components/live/use-call-live-session.ts` and `src/lib/live/use-live-transcript.ts` |

Use the [earnings calls](https://data.invinite.com/docs/earnings-calls),
[WebSocket](https://data.invinite.com/docs/realtime) and
[live sync](https://data.invinite.com/docs/live-sync) guides as the contracts.
The recording uses published audio and timed transcript data. Live audio uses
HLS plus WebSocket transcript frames. Align them on the documented call clock,
including its corrections, and handle reconnect/resume, gaps, audio URL expiry
and closing sockets on navigation. Keep API keys out of browser bundles, logs,
screenshots and persistent URL history. Use the dashboard's credential flow and
document the access needed for the live WebSocket and media operations.

## Build and demo checklist

- [ ] Calendar opens the correct detail page and visibly distinguishes dates
  from available media. Check a timezone boundary and a changed schedule.
- [ ] An authorized recording and its timed transcript stay in sync during
  play, pause and seek. Check manual scroll and follow resume.
- [ ] A **Simulation** plays back a checked-in, permitted fixture of live
  transcript frames and audio timing. Check late join, missing text, reconnect
  and call end. Keep this mode separate from a recorded call's **Replay**.
- [ ] After pipeline enablement, join one permitted real call. Check HLS audio,
  caption timing, rewind and return to live. Then check end, processing and the
  published recording when available. Run with authorized access only.
- [ ] Document setup and the replay and live entry points. Record a
  calendar-to-call clip and separate replay and verified live clips. Clear
  media rights for anything in the clips or repository. Mark fixtures and
  recorded segments visibly. Share each mode once its checks pass.
