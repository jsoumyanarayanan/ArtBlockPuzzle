Art Block Puzzle -- Technical Teardown & Architecture Report
Dec 3, 2026 · Narayanan
Art Block Puzzle ( com.moonstep.artpuzzle ) is a Unity merge-jigsaw game whose entire gameplay runs client-side; this report reconstructs its architecture, data model and engineering decisions from a static analysis of its three APK splits.

Overview
Art Block Puzzle is a merge-jigsaw game: a single picture is sliced into a grid of tiles, the tiles start scattered across that same grid, and the player drags and swaps them until every tile sits on its home cell and the image is whole. When neighbouring tiles meet correctly they fuse into one "family" and the seams between them vanish, which is the core moment-to-moment reward.
The product is a free-to-play title built in Unity and shipped as an Android App Bundle. Its defining architectural trait is that the entire game runs on the client: level layouts, the merge and swap rules, hint logic, difficulty tuning and the save system are all resolved ondevice. A backend exists only for the supporting roles any live F2P game needs -- streaming additional level content, remote-config tuning, analytics and billing verification.
This report reconstructs the app from a static teardown of its three APK splits and documents its data model, runtime systems and the engineering decisions worth highlighting.

App identity
The published artifact is a single Android App Bundle delivered as three splits: the base APK (Java/SDK code and the Unity data), an ABI split for 64-bit ARM native libraries, and a Unity asset pack carrying the bundled level art.

Attribute Package name Version Developer namespace Engine Scripting backend

Value
com.moonstep.artpuzzle
1.0.1 (build 789) AgaveGames (published as Moonstep) Unity 2022.3.62f2 IL2CPP (global-metadata v31)

Page 1 of 9

Attribute Primary ABI Min / target SDK Base APK ARM64 split Asset pack split

Value arm64-v8a Android 9 (API 28) / Android 16 (API 36) 92 MB 25 MB ( libil2cpp.so is 49 MB uncompressed) 98 MB

The requested Android permissions are consistent with a game of this kind and nothing more: internet and network state, vibration, notifications, wake lock, and the advertising and billing permissions pulled in by the ad SDKs and Google Play Billing. There are no location, camera, contacts or storage permissions.

Technology stack
The game is C# compiled to native code through IL2CPP, so gameplay lives in libil2cpp.so while Unity's own runtime sits in libunity.so . The managed assemblies recovered from the metadata show a clean separation between the studio's own code and the third-party services bolted on around it.

Layer Game engine Game code
Content system Tweening / animation Ad mediation Ad networks Backend services Attribution Social / sharing Payments Serialization

Technology Unity 2022.3.62f2 LTS C# ( Assembly-CSharp , ~835 types, ~5,000 methods) Unity Addressables (remote + local catalogs) DOTween AppLovin MAX AdMob, Meta Audience Network, Pangle Firebase (Analytics, Crashlytics, Remote Config) Adjust SDK Facebook SDK Google Play Billing (Unity IAP) Newtonsoft.Json

Page 2 of 9

Layer Debug tooling

Technology SRDebugger (StompyRobot)

The studio's own gameplay code is organised under clear namespaces ( AgaveGames , _Game.Scripts ), and each third-party concern is isolated behind a manager class rather than scattered through the game, which is a good sign of how the codebase is structured.

Level data format
Each level is a small Unity asset bundle holding three things: the finished picture ( Texture2D ), the sliced tile sprites ( Sprite ), and a TextAsset JSON that defines the puzzle. The JSON is the whole design of a level, and it is refreshingly simple:
{ "name": "brekkie_6990_5x5", "gridWidth": 5, "gridHeight": 5, "pieces": [ { "image": "0-0.png", "originGrid": { "x": 0, "y": 0 }, "startGrid": { "x": 3, "y": 2 } } ]
}

Field
name
gridWidth / gridHeight
pieces[].image pieces[].originGrid pieces[].startGrid pieces[].mainImageId

Meaning Level id, encoded as theme_id_grid (e.g. brekkie_6990_5x5 ) Board dimensions, from 3x3 up to 7x7 The tile sprite, named column-row.png The tile's home cell -- i.e. the solution The tile's scrambled starting cell Optional; groups tiles that start pre-joined as one larger piece

Page 3 of 9

The win condition falls straight out of this: the level is solved when every piece's current cell equals its originGrid . Grid size is the single difficulty dial -- a 7x7 is 49 tiles to place, a 3x3 only 9. Special-tile behaviours (pinned, flipped, hidden and sticker pieces) are kept out of this base schema and applied as separate per-level overlays loaded by name, which keeps the common-case level file clean and tiny.

Gameplay architecture
The runtime is built from focused single-responsibility managers, and the class names map almost one-to-one onto the mechanics. The main building blocks:

System
PuzzleManager Piece SnapManager
SwapManager / MoveSession
MergeManager PieceStrokeManager MergeCongratsManager HintManager
FlipManager / PinManager /
StickerManager SnapshotManager

Responsibility
Builds the board from the level JSON and owns the game loop
A single tile: drag handling, snapping, family membership
Validates and snaps a dragged tile to the nearest legal cell
Swaps the dragged tile with the one on the target cell
Fuses correctly-adjacent tiles into families and hides internal seams
Draws and removes the borders between tiles
Fires the Nice / Perfect / Mega Merge feedback
Finds possible matches and animates a suggested move
Apply the special-tile overlays per level
Persists the board mid-level so play resumes exactly where it stopped

A single move flows through these systems in a clear sequence: 1. The player drags a Piece ; SnapManager resolves which grid cell it is over. 2. On release, SwapManager exchanges it with whatever tile already occupies that cell.

Page 4 of 9

3. MergeManager checks whether the moved tile now sits correctly beside its pictureneighbours.
4. If so, the involved tiles merge into one family and PieceStrokeManager erases the seams between them.
5. MergeCongratsManager plays the appropriate praise, and SnapshotManager saves the new board state.
The design keeps rendering concerns (strokes, sorting order, dark-mode sprites) separate from game logic (matching, swapping, families), which is why the codebase can carry this many features without the core loop becoming tangled.
Logic-level walkthrough
This section drops one level below the architecture into how the key routines work. The system behaviour below is established directly from the recovered method and field names and the stored config keys; only the exact formulas and constants would need the native code opened to pin down.
Merge detection and family tracking. When a tile lands, MergeManager.CheckMatch looks at its grid neighbours and asks AreValidMergeNeighborsOnGrid / CanPiecesMatch whether they belong side-by-side in the original picture. Matching tiles are grouped by GroupPiecesByDestination and fused with MergeMultipleGroups , which assigns every tile in the group a shared root ( UpdateFamilyRoot , RootOf ) -- a classic union-find structure where a "family" is just all tiles pointing at the same root. Membership is validated by graph traversal: FindConnectedComponents and IsConnectedDfs confirm a family is physically contiguous. This is also why splits work: after the daily mode's gravity step, DissolveBrokenMergedFamiliesAfterGravity re-runs connectivity and RestoreOuterStrokesAfterFamilySplit puts the seams back if a family was broken apart.
Swapping and slot-finding. A drag that lands on an occupied cell becomes a swap. MoveSession computes candidate destinations with FindAllAvailableSlotsWithCenterPriority (it prefers moving things toward the board centre) and guards against accidental merges with HasUnintendedMerge / HasUnintendedMergeByPiece , so a swap never silently completes the puzzle in the wrong place. NormalizeShape and SetMoverTargetHasSamePattern let a multi-tile family swap with another slot of the same shape. The "easy" variants ( IsValidForEasySwapSingle , IsValidForEasyGridSnap ) are forgiveness logic -- they widen the snap tolerance, which is almost certainly tied to the difficulty tier.
Page 5 of 9

Hints. HintManager.GetPossibleMatches scans the board for any legal next merge; MoveAsHint / EasyHint then animate one. Hints are gated by IsHintEligible and a stored hint_count ( HintStorage ), with IsHintEligibleAds offering a rewarded-ad top-up and SetInfinite supporting a no-limit mode. So the hint economy is: spend a counter, watch an ad to refill, or hold an infinite entitlement.
Adaptive difficulty internals. Per level, DynamicDifficultyManager.BeginLevel picks a grid size from a scheme pool; on finish, ClassifyResult / Classify turn the raw result into an outcome and ApplyOutcome moves the player along a tier using the win streak. State persists through SaveState / LoadState into the keys dynamic_difficulty_tier , dynamic_difficulty_win_streak , dynamic_difficulty_move_ratio and a per-scheme pattern cursor ( AdvancePatternCursor ). The move_ratio (moves taken versus optimal) is the signal for whether a level felt hard, which is a smarter input than win/lose alone. Related touches like the "hard level" banner are probabilistic -- a stored roll is compared against a remote threshold before the banner shows.
The hidden second mode. PuzzleManager carries a whole "daily" variant that is not plain jigsaw: pieces queue in columns, fall under ApplyColumnGravityAnimated , and the game hunts for a completable picture with TryFindDailyImageToComplete and CountBoardImagesAfterNaturalFall before clearing it -- effectively a merge-meetsgravity puzzle reusing the same tile and family machinery. It is a good example of how the clean core systems let the team build a second game mode without a second engine.
Adaptive difficulty
Difficulty is not a fixed per-level curve. DynamicDifficultyManager watches the outcome of each level -- win, loss, skip, and the running win-streak -- classifies the result, and rebuilds the grid sizes of upcoming levels to hold the player in a comfortable band. A tier system and a size cap ( DynamicDifficultySizeCap ) prevent it from jumping too far in either direction.
What makes this well engineered is that the thresholds and tier settings are not hardcoded. They come from Firebase Remote Config ( DynamicDifficultyThresholds , DynamicDifficultyRemoteSettings ), so the studio can retune the whole difficulty model for any player segment without shipping an app update. There is even an on-device DynamicDifficultyDebugPanel that prints the current tier, forced grid sizes and the active report, which shows the system was built to be observed and tuned rather than guessed at.
The same remote-config-driven pattern repeats across the game: ad frequency, streak rewards and A/B variants are all resolved through RemoteConfigManager against keys fetched at startup, with sensible on-device defaults when the network is unavailable.
Page 6 of 9

Content delivery
The game ships a small set of levels inside the APK and streams the rest on demand through Unity Addressables, which keeps the install size down while giving effectively unlimited content.

Source Bundled in APK Streamed via Addressables Local reserve

Content 25 ready-to-play levels for instant, offline first play ~7,100 further levels downloaded on demand BackUpLevelManager keeps a downloaded buffer so play never stalls if the network drops

The streamed catalog is dominated by the mid-size boards, which matches where most players spend their time:

Grid size 3x3 4x4 5x5 6x6 7x7

Approx. streamed levels ~20 ~810 ~2,780 ~2,075 ~1,420

Level downloads, daily puzzles and A/B level variants each have their own manager and local storage class ( DownloadedNormalLevelStorage , DownloadedDailyLevelStorage , LevelAbManager ), and the whole pipeline is wrapped in timeout and fallback handling so a slow or failed fetch degrades gracefully to a built-in level rather than a broken screen.

Monetization and analytics layer
Roughly a third of the codebase is not the puzzle itself but the commercial and telemetry scaffolding that a live free-to-play title needs. It is cleanly separated from gameplay and worth noting as part of how complete the build is.
Ads. Monetization runs on AppLovin MAX mediation ( MaxManager ), pulling in AdMob, Meta Audience Network and Pangle. Interstitials are not shown blindly: InterstitialAdController gates them through a set of composable conditions -- levels

Page 7 of 9

played, daily playtime, install day, and returning from a pause -- each implemented as its own small rule class behind an IAdShowCondition interface. Rewarded ads back the hint and continue features.
Billing. InAppManager and NoAdsManager handle the Google Play Billing "No Ads" purchase, including fetching products, restoring entitlements and reconciling purchase state.
Analytics. Firebase Analytics, Crashlytics and Adjust are wired through FirebaseManager , with around 70 strongly-typed event classes -- level start/win/restart, hint used, tutorial progress, IAP funnel, and revenue milestones. Each event is its own class exposing GetEventName and GetAdditionalParameters , rather than loose string keys sprinkled through the code, which makes the analytics contract explicit and hard to get wrong.
This report describes the ad and analytics design as architecture; it deliberately does not enumerate the backend endpoints, keys or hosts, since those add nothing to understanding how the game is built.
Engineering highlights
Taken together, the teardown shows a product that is genuinely well put together. The points worth presenting:
Dead-simple data model. A level is just a grid size and a list of tiles with a home cell and a start cell. Anyone on the team could author or reason about a level without touching code. Single-responsibility managers. Matching, swapping, hints, stickers, difficulty, ads and analytics each live in their own class. The core loop stays readable despite a large feature set. Rendering split from logic. Strokes, sorting order and dark-mode sprites are handled separately from the matching rules, so visual polish does not complicate the game state. Remote-config everything. Difficulty, ad pacing, streaks and A/B tests are all tunable server-side without an app update -- the mark of a team that expects to operate the game, not just ship it. Graceful degradation. Level streaming has timeouts, local reserves and built-in fallbacks, so a bad network produces a backup level, not a broken screen. Resumable state. SnapshotManager saves the board mid-level, so the app can be killed at any moment and resume precisely. Explicit analytics contract. ~70 typed event classes instead of loose strings make instrumentation reliable and refactor-safe.
Page 8 of 9

Built to be observed. Debug panels for difficulty and SRDebugger hooks show the team built tooling to watch and tune the live game. The overall impression is of a mature free-to-play codebase: a small, elegant gameplay core wrapped in a disciplined, operable live-service shell.
Scope and method
This analysis is a static teardown of the shipped app -- the APK splits were unpacked and their contents read. The managed metadata ( global-metadata.dat ) was parsed to recover every class and method name, the IL2CPP native library and Unity libraries were identified, the manifest and permissions were read, and sample level bundles were decoded to confirm the level JSON schema and asset layout. What this gives: a complete and accurate picture of the app's structure, data model, systems and third-party stack. What it does not include: the line-by-line internal logic of individual methods, which would require decompiling the native IL2CPP code -- out of scope for this architecture report. A note for the team. Reverse engineering a third-party app is generally restricted by its terms of service, and this write-up is intended purely as an internal engineering appreciation of how the app is built -- not as a basis for copying it, modifying the app, or interacting with its servers. If the goal is to build something similar, the right path is a clean-room implementation of our own, informed by these patterns rather than their assets or code.
Page 9 of 9

