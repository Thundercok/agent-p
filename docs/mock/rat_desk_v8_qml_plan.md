# v8 → QML plan

Mock: `docs/mock/rat_desk_v8.html` (signed-off direction). Plan approved by the user on 2026-11-24.

Decisions (2026-11-24):
- State words: working `chờ chút`, done none, missed `trống`.
- Not-found: the controller sends an explicit outcome (`answerOutcome: "not_in_file"`); QML only reads it.
- Palette: the answer path (card + composer + backdrop) only for now, as new `chuot*` tokens in `DeskTheme`; other views stay sage.
- Mascot: remove `MascotArea` everywhere.

The answer path today: `PDFDesk.qml` → `ResultPaper.qml` (`PaperHeader`, `AnswerView`, `DeskProgress`) + `MascotArea.qml` + `Composer.qml`. Data comes from `liveSnapshot` built in `quick_pdf_controller.py`. The plan restyles that path. It adds no new engine behaviour except the not-found signal (open question 1).

## Piece → component

| v8 piece | QML | State / data it reads |
|---|---|---|
| Moods dusk / blush / night | `DeskTheme.qml`: purple tokens + a `mood` property. `night` replaces `darkMode`'s sage colours. Colours animate with `ColorAnimation` 1.8 s, or 0 with `reduceMotion` | `desk.mood` (new setting; night follows system dark) |
| Font | `FontLoader` for Patrick Hand (OFL, bundled in `rat/ui/fonts/`) | — |
| Blobs + grain | new `MoodBackdrop.qml` behind the card: 3 rounded `Rectangle`s with gradient + 2 inner contour borders, slow drift/rotate. `scale` Behavior: 1.12 while working, 0.92 + desaturate when not-found. Grain = tiled PNG, low opacity | `liveSnapshot.busy`, `desk.notFound` |
| Card + wobbly outline | `ResultPaper.qml` shell becomes Chuột's card: 440 px, a `BorderImage` of a hand-drawn rounded box (QML has no SVG displacement filter), purple lip below | — |
| Chuột tag | `Rectangle` + `Label` anchored on the top edge (−19 px), accent fill | — |
| Copy / minimise | existing copy + collapse actions moved into two pills on the top-right edge | `liveSnapshot.canCopy`, `desk.expanded` |
| BẠN HỎI box | `AnswerView`'s `answerQuestionCard` restyled: dashed border via `Shape`/`ShapePath` `DashLine`, small "BẠN HỎI" label, tap to expand (behaviour already there) | `liveSnapshot.userQuery`, `desk.answerQuestionOpen` |
| 3 sticker steps + arrows | new `StepStickers.qml`: fixed 3 slots *tìm đoạn → đối chiếu → trích nguồn*. Slot is **done** when `processSteps` has its stage (`Tìm`, `Đối chiếu`, `Nguồn`); **working** = first not-done slot while busy; **missed** = `tìm đoạn` when not-found. Extra stages (`Mở rộng`, `Tính`) stay in the existing process-details drawer. Sticker = `Rectangle` radius 9 + `MultiEffect` shadow. Arrows faint, darker once the step before is done | `liveSnapshot.processSteps`, `busy`, `desk.notFound` |
| State words | one JS object in `StepStickers.qml`: working `chờ chút`, done none, missed `trống` | — |
| File row, trang chip, stamp | `RowLayout`: file name, page chip from `answerSources[0]`, stamp pops (`scale` Behavior, `Easing.OutBack`) when verification is `PASS`. `FAIL` shows the existing "Chưa khớp nguồn" in warn ink | `fileName`, `answerSources`, `answerVerification` |
| Chuột's voice line | new `VoiceLine.qml`: 22 px, typed out by a `Timer` (instant with `reduceMotion`). Lines come from the step slots, not `status` (which says "Bước n: …"): *để Chuột tìm trong tệp nhé.* / *thấy ở trang N. giờ so lại với trang gốc.* / *tệp này không nói gì về điều đó.* Hidden once the answer or not-found arrives | step slots, page number |
| Answer | existing `answerText` / `answerHtml` rendering, restyled: title 26 px, body 19 px, accent terms and markers. Shown as it arrives, no fake typing | `answerText`, `answerHtml` |
| Source box | existing source block restyled as the inset box: title, "mục …", "N tham chiếu · đã kiểm tra với trang gốc", two round pills: save to notes, open page | `answerSources`, `answerVerification` |
| ▼ | small accent `Label` on its own line at the card's bottom-right, visible when the answer is done; gentle nudge unless `reduceMotion` | `phase === "result"` |
| Not-found | in the card instead of the answer: "Tệp này không có đoạn nào nói về điều bạn hỏi." + pills *chọn tệp khác* (existing pick-file action) and *hỏi cách khác* (focus composer) | `desk.notFound` (see question 1) |
| Composer | `Composer.qml` restyled as its own box below the card: input, round send button, meta row "hỏi tiếp Chuột", attach, close. Keeps its current behaviour | as today |
| Mascot | v8 has no mascot → `MascotArea` not shown on this view (question 3) | — |

## Order

1. `DeskTheme` palette + mood + font (everything else reads these).
2. `MoodBackdrop`.
3. Card shell, tag, edge pills, BẠN HỎI box.
4. `StepStickers` + state words.
5. File row, page chip, stamp.
6. `VoiceLine`.
7. Answer, source box, ▼.
8. Not-found state.
9. Composer box.
10. Tests: keep existing `objectName`s (`answerQuestion`, `answerVerificationBadge`, `processStepsRepeater`, …) so current tests still find them; add a test for the slot mapping (processSteps → done/working/missed) and the not-found switch. Verify headlessly (offscreen grab), not by GUI.

## Still needed before step 1

- The Patrick Hand font file (OFL, Google Fonts) has to be downloaded into `rat/ui/fonts/`. Needs the user's OK to download.
