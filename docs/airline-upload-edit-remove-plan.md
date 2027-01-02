# Airline portal: edit and remove uploaded files

Status: **plan only, nothing built.** Based on reading the code; no new test was run for it.

## 1 · What is there today

Airline portal → **Uploads** has three upload cards and a **History** table. History is read only: an airline can see a
file's status and its refused lines, and nothing else. To fix a mistake it must upload another file, and that does not
always work.

| Mistake | What uploading again does today |
|---|---|
| Wrong gender or seat | Fixed: the newer line wins |
| Wrong name | Mostly: the airline's record is corrected, but a traveler known only from the airline keeps the old name on screen |
| **Wrong boarding pass number** | **Not fixed.** The first number stays, and a documents line with a different one is refused |
| **Wrong tag number** | **Not fixed.** The wrong tag stays, and the right one is refused as one too many |
| **Passenger who should not be there** | **Not fixed.** They stay on the flight and count as missing documents |
| Wrong line in a schedule still waiting for Ops | Fixed only if the new file names all the same flights |
| Flight that should not be in an accepted schedule | Not fixed: only Ops can change it |

Two reasons edit and remove cannot simply be added as buttons:

1. **The file is not kept.** Only schedules save their lines. For passenger lists and documents, Check In keeps the counts
   and the refused lines, so there is nothing to open for editing.
2. **The file has already done its work.** Importing it changed travelers, tags and bags, and nothing records which
   upload changed what. Deleting the history row alone would leave all of that in place.

## 2 · The idea

> **A file can be changed until Check In has started working with it. This is decided line by line, not file by file.**

* **Edit** opens the file's lines in a table. Only the lines that changed are applied.
* **Remove** takes back what the file did, after showing exactly what will and will not be taken back.
* A line already in use is **locked**, and says why. The rest of the file can still be changed.
* The history record is never erased. A removed file is marked **Removed** (who, when, why) and hidden behind
  **Show removed (n)**.

## 3 · What the airline can do, by file and status

| File | Status | Edit | Remove |
|---|---|---|---|
| Any | Not accepted · Refused | Fix the lines and send again | Yes; it changed nothing |
| Schedule | Pending (waiting for Ops) | Yes; Ops sees the corrected one | Yes; it leaves Ops' list |
| Schedule | Accepted | Sends a **correction** to Ops | Sends a **removal request** to Ops |
| Passenger list | Imported | Yes, unlocked lines | Yes, unlocked lines |
| Boarding passes + tags | Imported | Yes, unlocked lines | Yes, unlocked lines |
| Any | Replaced · Removed | No | No |

An accepted schedule stays with Ops because you decided that Ops owns the flights. The airline never changes or cancels
a flight by itself.

### When a line is locked

| Line | Locked when | Shown as |
|---|---|---|
| Passenger | Backend has verified the traveler | "Verified by Check In" |
| Passenger | Their boarding pass or tags are on file (remove only) | "Remove their tags first" |
| Tag | The paper tag was attached to a bag, scanned, left unused or void. A tag only *reserved* for a bag in the system is not locked | "Already used" |
| Boarding pass | It was given to the traveler | "Already given to the traveler" |
| Tag or boarding pass | Backend marked the printed pack received | "Check In has the printed pack" |
| Tag or boarding pass | The collector has set off to this traveler | "Collection has started" |
| Any | The flight is cancelled or closed | "Flight closed" |
| Any | A later file changed the same passenger or tag | "Changed by a later file" |

A locked line has one action: **Ask Check In**, which opens that flight's message thread with the line already written in.

## 4 · The screens

**History**: each row gets one visible button, **Edit**, and a ⋯ menu with **Download file** and **Remove file…**.
Backend and Ops share this table but do not get these actions; they see the new statuses and the changes.

**Edit** (drawer):

* One row per line, with the same columns as the file. Refused lines come first, with their reason beside them.
* Locked lines are grey with the reason. Lines can be added or deleted.
* A search box and pages of 50 lines, so a file with thousands of lines stays usable.
* **Check changes** shows a summary before anything is saved: "2 tags replaced, 1 passenger corrected, 1 line added,
  1 refused: tag number has 9 digits". **Save changes** then applies it.

**Remove file** (confirm box), for example:

> **Remove "sv-documents-20-may.csv"?**
> 36 tags and 18 boarding passes will be taken back. SV 1821 · 20 May will show documents missing again.
> **4 lines stay** because they are already in use: see them.
> Reason (required): ______  **Remove 54 items** · Cancel

If some lines stay, the file's status is **Partly removed** and it still lists those lines.

## 5 · What happens behind it

### 5.1 Kept for every new upload

| Field on `airlineSubmissions` | Why |
|---|---|
| `csv` | The lines, so they can be opened again (schedules already have it) |
| `applied[]` | For each line: the traveler and tag it created or changed |
| `revision`, `edits[]` | Who changed what and when, with the old and new value |
| `removed_at`, `removed_by`, `remove_reason` | The removal |

Travelers' airline data and tags also get the id of the upload they came from. That is how "changed by a later file" is
known.

These fields live inside the existing `data` column, so **no SQL has to be run**.

**Size:** our 10-traveler documents file is 1.3 KB, so 2,000 travelers would be roughly 260 KB. Every browser keeps a copy
and browsers allow about 5 MB, so the lines are dropped once all of the file's flights are closed. The record stays.

### 5.2 The rules for taking something back

* **Replace a tag**: the new number takes the old one's place on the same bag. The bag's status does not change.
* **Remove a tag**: the bag goes back from *Tag Assigned* to *Data Verified* and waits for a tag, as it does today when
  there is none. Bags only move forward, so this needs one named helper in `bagService`, like the one that takes a bag
  off an airport truck. The number becomes free, so it can be uploaded again.
* **Correct a passenger**: applied to the traveler that line created, even if the passport or booking reference is what
  changed. Uploading again can make a second traveler when both change.
* **Correct a passenger's flight**: they move only if no bag or visit exists yet (the existing `moveToDeparture` rule);
  otherwise the line is refused and Backend is told.
* **Remove a passenger**: the airline's data is taken off the traveler. If an earlier file still names them, that line
  applies again. If Nusuk or the Hajj Mission knows them, they go back to *waiting for the airline*. If nobody else does,
  the record is deleted.
* **The documents status** (received, short, late) is worked out again. If the numbers become incomplete, reminders start
  again.
* **Everything is checked again at the moment of saving**, because Check In may have started in the meantime. If someone
  else edited the same file, the save is refused and the file reopens.

### 5.3 Where the code goes

| Part | Change |
|---|---|
| `shared/services/airlineUploadChangeService.js` (new) | `openUpload`, `previewEdit`, `applyEdit`, `previewRemove`, `removeUpload`, and the one lock rule `lineLock` |
| `airlinePortalService` | Saves `csv` and `applied`; new statuses `Removed`, `Partly removed` |
| `airlineDocsService`, `backendService`, `travelerService`, `tagService` | Report what each line changed |
| `bagService`, `tagService` | The step back, and replacing or freeing a tag |
| `shared/rbac.js` | One new permission, `airline_upload:change`, for the airline role and its own files only |
| `shared/ui/airlineUploads.js`, `airline-portal/js/views/` | The buttons, the edit drawer, the confirm box |

The preview and the save use the same code; the preview runs on a copy. So what the airline is shown is what happens.
Changed lines go through the same checks as an upload, including "not another airline's flight or passenger".

### 5.4 Who is told

| Change | Told |
|---|---|
| Passenger list or documents edited or removed | Backend, one message per change, with counts |
| Pending schedule edited or removed | Ops |
| Accepted schedule: correction or removal request | Ops, who accepts or refuses with a reason |
| Ops' answer | The airline |

Every change is also in the audit trail under the airline's account.

## 6 · Phases

| Phase | What you get |
|---|---|
| **1 · Keep and fix** | Every new upload keeps its lines. **Download file**. Edit and remove for files that changed nothing yet: Pending, Refused, Not accepted |
| **2 · Boarding passes + tags** | Edit and remove with line locks and preview. Solves the wrong tag number |
| **3 · Passenger list** | The same for passengers. Solves the passenger who should not be there |
| **4 · Accepted schedules** | Correction and removal requests, answered by Ops |

Phase 1 comes first because **files uploaded before it have no saved lines**. Those stay as they are: no Edit or Remove,
with the note "Uploaded before editing was possible. Send a corrected file or message Check In."

**Tests in each phase:** every row of the tables in §3; upload → remove → upload the same file again gives the same
result; another airline is always refused; Check In starting work between preview and save; two devices at once; and one
browser walk-through on desktop and phone. `npm run check` stays green, and `CLAUDE.md` and `airline-portal-plan.md`
("a file is never deleted") are updated.

## 7 · Questions for the owner

1. **Should the airline's edits to passengers and documents apply at once, or wait for Backend's approval?**
   Suggested: at once, and Backend is told. Uploads already work that way, and locked lines protect work in progress.
2. **Should a verified passenger be locked?** Suggested: yes. Otherwise the airline could change a name Backend has
   already checked. The airline uses **Ask Check In**.
3. **Should tags lock once Backend has the printed pack?** Suggested: yes. A new number on screen would no longer match
   the tag on paper.
4. **When Ops accepts a request to remove a flight:** suggested: a flight with no passengers is deleted; one with
   passengers goes through the normal **Cancel flight**, which tells everyone.
5. **Should Backend and Ops also be able to edit or remove an airline's file?** Suggested: not now. They already have
   their own screens for corrections.
