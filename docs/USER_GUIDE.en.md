# OmiComic · User guide

In the app: Settings → About OmiComic → User guide. Browse a category or search by keyword, even offline. This document uses the same content as the in-app guide.

[Getting started](#guide-start) · [Library](#guide-library) · [Reading](#guide-reading) · [Shortcuts](#guide-shortcuts) · [Appearance](#guide-appearance) · [Troubleshooting](#guide-help)

<a id="guide-start"></a>

## Getting started

<details>
<summary>How do I install and open the Mac app? · macOS</summary>

Choose arm64 for Apple Silicon (M-series), or x64 for Intel Macs. Open the DMG and drag OmiComic into Applications, or unzip the ZIP and move the app there. This release has no Apple Developer ID signature or notarization. After verifying that the download came from the official GitHub Release, an unidentified-developer or notarization warning can be handled through System Settings → Privacy & Security → Open Anyway after attempting to open the app.

</details>

<details>
<summary>How do I add comics to the library?</summary>

Keep each comic in its own folder or archive, then add their parent folder to the library. For example, Comics → Volume 1 → 001.webp, 002.webp: add Comics. Adding a folder does not copy or move files.

**Windows**: Use Add folder, or drag one folder from your file manager onto any OmiComic screen. Adding it keeps your current view. Use Open file for individual comic files; files outside the library appear in Temporary.

**macOS**: Use Add folder, or drag one folder from your file manager onto any OmiComic screen. Adding it keeps your current view. Use Open file for individual comic files; files outside the library appear in Temporary.

**Android**: Open Library, tap the top-left menu, then Add folder. Choose the folder in the system picker and grant access, then tap a comic card to read. Add folder and Open file keep the drawer open while the system picker opens.

</details>

<details>
<summary>How do I resume reading?</summary>

Reading progress is saved automatically. If Show home screen is off, use Recent reads to continue.

**Windows**: Double-click a recent cover on Home, click Continue reading on hover, or use the Omi icon at the top left.

**macOS**: Double-click a recent cover on Home, click Continue reading on hover, or use the Omi icon at the top left.

**Android**: Tap a recent cover on Home. Reading progress is saved automatically.

</details>

<details>
<summary>Which comic and image formats are supported?</summary>

Supported: image folders; JPG/JPEG/PNG/WebP/BMP/GIF images; ZIP/CBZ, RAR/CBR, 7z/CB7, PDF, EPUB and DRM-free MOBI (traditional, KF8 and dual-format). Archives do not need extracting; EPUB/MOBI progress is shown by chapter. MOBI supports files up to 256 MiB and text up to 8 MiB, excluding DRM and HUFF/CDIC compression. Convert unsupported files to EPUB first.

</details>

<a id="guide-library"></a>

## Library

<details>
<summary>Are browsing positions remembered?</summary>

PC and Android remember positions for each section, bookshelf category, shelf and library folder. Grid and list positions are remembered separately within the running session. Switching sections or going Back restores them; selecting the active navigation entry again returns to the top of its root level. Restarting clears browsing positions, including settings and detail previews. Comic reading progress remains saved.

</details>

<details>
<summary>How do I open a comic and preview its pages?</summary>

The large image on a card is its cover. The heart adds or removes a favorite; the three dots open details with the file location, tags, description and page thumbnails.

**Windows**: Double-click a card to open it. In details, double-click a page thumbnail to read from that page. Double-click the description to edit it; click outside the editor to save.

**macOS**: Double-click a card to open it. In details, double-click a page thumbnail to read from that page. Double-click the description to edit it; click outside the editor to save.

**Android**: Tap a grid card to read. In list view, tap the cover for details or the title to read. Tap a page thumbnail in details to start there; returning keeps the preview group. The heart at the top right toggles favorites; long-press for organization actions.

</details>

<details>
<summary>How do I search and filter?</summary>

PC and Android share the same search syntax. Library search includes every subfolder of the active root and matches each file or folder by its own name, notes and tags, excluding its path. Results appear in discovery batches, with folders before comics in each batch; later results append without moving existing hits or your page position. Favorites and Bookmarks search their current view. Bookmarks also match bookmark titles and page names. Separate conditions with English or Chinese commas; choose Any condition or All conditions in Settings → Library → Condition matching. The same setting controls multiple selected tags.

**Windows**: Ctrl+K focuses search.

**macOS**: ⌘+K focuses search.

- **school,daily**: Any condition matches either term; All conditions requires both.
- **Keywords with spaces**: By default, blue moon stays one keyword. Enable Space-separated conditions to require every unquoted space-separated term.

</details>

<details>
<summary>What advanced search syntax is available?</summary>

Both platforms support the syntax below. Space-separated conditions are off by default and can be enabled in Settings → Library. Spaces, commas and pipes inside quotes remain literal. Separate exclusions too: tag:school,-romance with All conditions requires school and excludes romance.

- **adventure | growth**: Always matches either condition, regardless of the condition setting.
- **-school**: Exclude entries containing this keyword.
- **tag:school**: Search tags only.
- **name:volume**: Search names only; title: is also supported.
- **note:later**: Search notes and supplementary text.
- **tag:school$**: Match the complete tag. artist:Alice$ also matches a full namespaced tag.
- **"blue moon" / tag:"full color"$**: Quotes preserve a phrase, including spaces and separators in names or tags.

</details>

<details>
<summary>How do compact windows and tablets adapt?</summary>

**Windows**: Wide windows keep page navigation in the footer. Compact windows place page and selection actions above the cards at the lower right, with labels beside their icons. Page numbers and page size stay in the footer, and the top toolbar stays on one row. Card size has seven levels based on the default window. Resizing adjusts their size within a limited range; wider windows fit more columns.

**macOS**: Wide windows keep page navigation in the footer. Compact windows place page and selection actions above the cards at the lower right, with labels beside their icons. Page numbers and page size stay in the footer, and the top toolbar stays on one row. Card size has seven levels based on the default window. Resizing adjusts their size within a limited range; wider windows fit more columns.

**Android**: Tablets automatically add grid columns as the screen grows; wide list layouts use two columns. The grid setting remains your phone density baseline. Rotation adjusts the layout, while settings and sheets keep comfortable widths.

</details>

<details>
<summary>How do I browse random comics?</summary>

Library, Favorites and Bookmarks support random browsing after search and tag filters. Your page size sets the batch size; use Shuffle again to change the order. In the library, random browsing covers the current folder and its subfolders. Known comics appear first while the remaining subfolders are indexed in the background. Each image folder is one book. Newly discovered comics join the next shuffle. Reading preserves the current batch; turning random off restores the ordinary order and position.

**Windows**: Random reading sits immediately right of Add folder in the footer; enabling it reveals the refresh icon within the same control, separated by a vertical line.

**macOS**: Random reading sits immediately right of Add folder in the footer; enabling it reveals the refresh icon within the same control, separated by a vertical line.

**Android**: Open display options at the top right and enable Random beside sorting; the page control becomes Shuffle.

</details>

<details>
<summary>How do folder navigation and position restore work?</summary>

Select Library, Shelves or another navigation entry again to return to its top level. Back restores the previous list position; returning from a folder opened in search restores that search.

**Windows**: The footer keeps Back and Forward; Forward reopens the directory you just left.

**macOS**: The footer keeps Back and Forward; Forward reopens the directory you just left.

</details>

<details>
<summary>Does removing a favorite, shelf item or bookmark delete the file?</summary>

No. Removing a favorite, shelf item, bookmark or history entry only removes that record. The comic file remains. Remove index only keeps the file but clears related records; restoring the index does not restore progress that was cleared.

**Windows**: Only explicitly choosing to delete the local file sends it to the Recycle Bin. Renaming a local file updates related references.

**macOS**: Only explicitly choosing to delete the local file sends it to the Trash. Renaming a local file updates related references.

**Android**: Delete local file is permanent. Deleting a folder includes its contents; check the path before confirming.

</details>

<details>
<summary>How do tag suggestions and Quick tags work?</summary>

When adding a tag, type part of its name to see existing tags. Suggestions scroll horizontally below the input, with faded edges and no scrollbar. In tag management, drag to reorder and click to highlight a selection; only Delete is red. Quick tags uses existing tags: select available tags below and press Add, or select assigned tags above and press Remove.

**Windows**: Scroll suggestions with the wheel or drag them. Open Quick tags to the left of Rename on the detail page.

**macOS**: Scroll suggestions with the wheel or drag them. Open Quick tags to the left of Rename on the detail page.

**Android**: Swipe suggestions horizontally. Swipe left on the detail page to open the Quick tags drawer from the right.

</details>

<details>
<summary>Can I browse a folder without saving it to the library?</summary>

Yes. Open location browses the containing folder temporarily without adding a saved library root.

**Windows**: Choose Open location from a Temporary storage or Recent reads card’s context menu. If a recent item is outside the library, Add containing folder to library is also available.

**macOS**: Choose Open location from a Temporary storage or Recent reads card’s context menu. If a recent item is outside the library, Add containing folder to library is also available.

**Android**: Choose Open location in a recent item’s actions. A file-only permission may require choosing its containing folder in the system picker; the folder can then be browsed without saving it to the library.

</details>

<a id="guide-reading"></a>

## Reading

<details>
<summary>What do the reading controls do?</summary>

**Windows**: The horizontal ellipsis beside Immersive opens the sidebar with fitting, spread splitting and image adjustments expanded. Click outside or press Esc to close it without turning a page.

**macOS**: The horizontal ellipsis beside Immersive opens the sidebar with fitting, spread splitting and image adjustments expanded. Click outside or press Esc to close it without turning a page.

**Android**: Reading settings place spread splitting on the second row and Immersive beside Image adjustments on the third. Active controls use the theme accent color.

- **Single / double**: Choose pages shown together; narrow windows show one page at a time.
- **Reading direction**: Switch left-to-right / right-to-left.
- **Horizontal / vertical**: Change how pages are arranged.
- **Panorama**: Read continuously; horizontal fits height, vertical fits width.
- **Progress / page number**: Click, drag or enter a page number to jump.
- **Bookmark / play**: Save the current page / start or pause auto-reading.

</details>

<details>
<summary>How do I split wide pages and read their page numbers?</summary>

Spread splitting is off by default and saved per book. In normal single-page mode, image and PDF pages with a width-to-height ratio of at least 1.2 are divided down the middle, in the selected reading order. The original page total stays unchanged: 12L/100 and 12R/100 identify the physical left and right halves. Bookmarks and resume retain the half. Double-page and panorama modes show the whole page; splitting returns in normal single-page mode. This changes display only and also cuts wide illustrations in half.

</details>

<details>
<summary>How do I zoom and pan?</summary>

Normal reading offers fit window, width, height or original size. Panorama chooses fitting from the reading flow and remains scrollable when reduced. Free zoom ranges from 25% to 600%; 100% is the default size of the current fit mode, rather than the original pixel ratio. After panning an enlarged image, release to coast. Press to stop, drag in the opposite direction to reverse, or let the image stop at its boundary.

**Windows**: Open Zoom in the top toolbar for a slider centered on 100% and Reset size below it. Ctrl+wheel zooms; left-drag pans; double-click the center to reset. Reset animates smoothly and can be interrupted by a new zoom or drag. F toggles immersive reading; move to the top or bottom for tools.

**macOS**: Open Zoom in the top toolbar for a slider centered on 100% and Reset size below it. ⌘+wheel zooms; left-drag pans; double-click the center to reset. Reset animates smoothly and can be interrupted by a new zoom or drag. F toggles immersive reading; move to the top or bottom for tools.

**Android**: Pinch to zoom. Double-tap to zoom the image is enabled by default: double-tap the detail you want to see to enlarge it to 2×; double-tap again to reset. Drag horizontally to turn normal pages or spreads. When enlarged, pan to the image edge and keep dragging to turn. Panorama scrolls continuously. Zoomed single and double pages can fill the status-bar and camera area while controls stay clear of the camera.

</details>

<details>
<summary>How do I use double-tap zoom or immediate tap paging? · Android</summary>

Double-tap to zoom the image is on by default. Double-tap the detail you want to enlarge to 2×, and double-tap again to reset. Turn it off in reading settings or Settings → Default reading; your choice survives restarts. When enabled, single taps wait about 0.18–0.20 seconds after release to distinguish a double tap. When disabled, releasing a tap immediately turns the page or toggles the toolbar; pinch zoom remains available. In normal reading, tap the sides to turn pages and the center to show or hide tools. Panorama tap paging has its own separate switch.

</details>

<details>
<summary>Where can I click to turn pages on PC? · Windows / macOS</summary>

In horizontal reading, click the left 40% or right 40% of the reading area, including the image sides, to turn pages. The middle 20% keeps existing actions such as revealing tools. Left is previous and right is next by default; right-to-left reading reverses them. This applies to normal single/double pages and horizontal panorama. Vertical reading keeps the top and bottom 25% click zones. A drag that moves beyond the click threshold does not also turn a page. While enlarged, horizontal mouse click zones shrink to 20% on each side, leaving more room to pan. On PC, double-clicking the center resets size; use Ctrl / ⌘+wheel or the Zoom menu to enlarge.

</details>

<details>
<summary>How do I organize chapters into folders?</summary>

Select Chapters next to the bookmark icon in the reader toolbar. When chapters are available, each row shows the chapter title on the left and its starting page on the right. The page list shows the padded code (001, 002, 003) on the left and the page position (1, 2, 3) on the right.

- **Ordinary image folders**: Keep the images in one folder and name them like “Chapter 01-001.jpg”, “第一卷-001.jpg”, or “第一回-001.jpg”. Use at least two section prefixes. You can also use “序章-001.jpg” (prologue), “终章-001.jpg” (final chapter), “番外-001.jpg” (extra), or “番外02-001.jpg”. When these Chinese volume, installment, or special-section names are present, ascending filename order puts the prologue first, followed by the main chapters, final chapter, and extras. Pages within a section follow their page numbers.
- **Comic archives**: Put each chapter’s images in a separate sibling folder inside one archive. For example, Comic.cbz can contain 01 First chapter/001.jpg and 02 Second chapter/001.jpg. Folder names become chapter titles. Prefix them with 01, 02 and so on to set the order. A shared book folder inside the archive is fine. Individual image folders in the library open as separate comics.
- **Chapter parts and decimals**: Ascending filename order sorts numeric prefixes or chapter numbers first, for example 1, 1.2, 1.5, 1.9, 2. Within a chapter, 前編 / 中編 / 後編, 上 / 中 / 下, and Part 1 / Part 2 sort in reading order. Use numeric prefixes to set the full order. Example archive chapter: “Book 1.5 Part 1 [note]”. Example image filename: “Chapter 1.5 Part 1-001.jpg”.
- **Nested archives**: You can also put separate chapter archives inside a single archive. Their filenames become chapter titles. Each inner archive can be up to 512 MiB.
- **PDF and EPUB**: PDF uses the file’s embedded bookmarks that link to pages. To add chapters, use a PDF editor to create bookmarks pointing to each chapter’s first page, save, and reopen the file. EPUB uses its embedded navigation. A PDF with only a printed or scanned contents page shows the page list.

</details>

<details>
<summary>How do EPUB and MOBI navigation work?</summary>

EPUB and MOBI progress is chapter-based. Use Previous/Next and the progress bar to switch chapters, then scroll within each chapter. Image-only EPUB chapters add no text margins or separate page number; text chapters keep normal reading margins. MOBI currently uses a format placeholder cover. See supported formats for the limits of DRM-free MOBI (traditional, KF8 and dual-format).

</details>

<details>
<summary>How do I enable auto-reading?</summary>

Press play to start and pause to stop. Normal mode advances at intervals; panorama scrolls continuously. Leaving the reader or reaching the end stops it. Auto-reading and panorama scrolling speeds are global settings shared by details and the reader, and persist after restart.

**Windows**: Open Settings → Comic reading settings from the comic details to set interval and speed. Manual actions stop playback.

**macOS**: Open Settings → Comic reading settings from the comic details to set interval and speed. Manual actions stop playback.

**Android**: Play is at the right end of the progress bar. Set speed in Comic reading settings; manual actions pause temporarily, then resume.

</details>

<details>
<summary>Do image adjustments change my files?</summary>

No. Brightness, contrast, gamma and color effects change display only; Reset restores the original view. Sharpening and denoising do not apply to EPUB; set both to zero if details look soft.

- **Scope**: Image adjustments apply to every comic and persist when switching books or restarting.

</details>

<a id="guide-shortcuts"></a>

## Shortcuts

<details>
<summary>How do Mac windows and Command shortcuts work? · macOS</summary>

Use the native window buttons at the top left. Closing the window keeps the app available; click its Dock icon to reopen it. ⌘+Q quits, and Control+⌘+F toggles system fullscreen. ⌘+K focuses search, ⌘+wheel adjusts cards or reading zoom, and ⌘+A selects all in selection mode. The Mac Delete key usually acts as Backspace; Fn+Delete sends forward Delete.

</details>

<details>
<summary>Reading keys · Windows / macOS</summary>

- **← / →**: Turn pages in the selected reading direction.
- **PageUp / Backspace**: Previous page or spread.
- **PageDown / Space**: Next page or spread.
- **Home / End**: First / last page.
- **↑ / ↓**: Previous / next comic when available.
- **F / Esc**: Toggle immersive mode / dismiss overlays, leave immersive mode, then go back.

</details>

<details>
<summary>Library keys and mouse · Windows / macOS</summary>

- **Ctrl / ⌘+K**: Focus search.
- **Ctrl / ⌘+wheel**: Resize resource cards or page thumbnails in details; zoom while reading.
- **Middle-drag**: Reorder where manual sorting is supported.
- **Ctrl / ⌘+A / Delete**: Select all / remove entries in selection mode.
- **PageUp / PageDown**: Jump to the previous / next list group when pagination is shown.
- **Esc**: In random mode, exit random first. Later presses dismiss menus, selection or search as applicable, then return to the parent folder.

</details>

<details>
<summary>Touch and volume keys · Android</summary>

- **Tap center**: Show / hide the toolbar.
- **Swipe / pinch**: Drag sideways to turn normal pages or spreads. When enlarged, pan to an edge and continue dragging to turn. Panorama scrolls continuously. Pinch to zoom; panning coasts after release and stops when pressed.
- **Long-press card**: Open actions, selection or ordering.
- **Drag progress**: Jump live; tap preview thumbnails to refine.
- **Volume + / −**: Enable volume-key paging in Default reading for previous / next page; direction can be reversed.
- **Panorama tap paging**: Off by default. Enable it below Volume-key paging and Reverse volume-key direction in Default reading or reader settings. Tap top/bottom or left/right edges to turn; tap the center for tools, or double-tap the center to reset size.
- **Back key / gesture**: Exit random mode first; later Back actions dismiss the keyboard, menus or search as applicable, then navigate back.

</details>

<a id="guide-appearance"></a>

## Appearance

<details>
<summary>How do I change theme and display size?</summary>

**Windows**: Settings → Appearance: choose theme and language, and adjust global and page-number text sizes. Change card size in View.

**macOS**: Settings → Appearance: choose theme and language, and adjust global and page-number text sizes. Change card size in View.

**Android**: Settings → Appearance: choose theme and language, then adjust global and information text sizes independently for the phone. Select a view to set grid columns or cover size. Each view keeps its own layout.

</details>

<details>
<summary>How do I choose the startup page?</summary>

Settings → Default reading → Startup page: choose Home, Library, Bookshelf, Favorites, Bookmarks or Recent reading; PC also offers Temporary files. The next launch opens the top of that section’s root level. Choosing Home also enables the home screen.

</details>

<details>
<summary>How do I enable or disable Home?</summary>

Settings → Appearance → Show home screen controls whether Home is available. The startup page follows your choice in Default reading. Selecting Home as the startup page enables it again.

</details>

<details>
<summary>How do I change the home mascot? · Windows / macOS</summary>

Settings → Appearance → Home mascot: choose an image, crop and save. PNG/JPG/WebP/BMP up to 20 MB. Custom art hides all default Omi mascots; Restore default brings them back.

</details>

<details>
<summary>Defaults or per-comic settings?</summary>

Default reading → Default fit mode offers Fit window, Fit height, Fit width and Original size on both platforms. New comics use the default; resumed comics retain their saved fit mode. Page order and auto-reading speed are also saved per comic; open that comic's details before changing reading settings. PDF/EPUB retain document order.

</details>

<details>
<summary>How do I export, import or restore app data?</summary>

Open Settings → Safety and backup. Export filenames include OmiComic, the platform and date/time. Backups contain progress, favorites, bookmarks, shelves, tags, notes and settings, excluding comic files, caches and custom home artwork. Preview an import, choose Merge or Replace, and decide which conflicting records to keep. Original paths and authorized local libraries are checked automatically for unique folder matches, without a full-library scan or content hashing. Unmatched folders can be selected manually or left for later. A pre-import backup can be restored in Safety and backup. Import and restore reload the library.

</details>

<a id="guide-help"></a>

## Troubleshooting

<details>
<summary>How do I check for updates?</summary>

Open Settings → About OmiComic and select Check for updates below the user guide. The result appears inside the button. When a version is available, click that action to open the official release page and choose a download. Failed checks can be retried. An automatic check also runs 15 seconds after startup, at most once per day for each platform and version; it does not download or install updates. Mac packages match your processor architecture.

</details>

<details>
<summary>Can I add a folder by dropping it? · Windows / macOS</summary>

Yes. Drag one folder from your file manager onto the OmiComic window and release it. Home, the reader, settings and other screens all accept folders without interrupting reading. Existing folders are not added twice, and files are neither copied nor moved. Drop one folder at a time; use Open file for files.

</details>

<details>
<summary>Does one card mean one page or one comic?</summary>

A card is an entry in the current folder, not necessarily one page. Folder cards open folders; archive, PDF and EPUB cards open a comic or document. Inside an image folder, each image has its own card; opening one lets you read the other images in that folder too. For browsing by book, keep each comic in its own folder or archive.

</details>

<details>
<summary>Library, shelves, favorites or bookmarks?</summary>

Use Library to browse added folders, shelves to organize comics, favorites for quick access, and bookmarks to mark a page. These keep references without copying or moving your files.

- **Library**: Shows the folders you added and the comics inside them.
- **Shelves**: Create groups such as To read, an author or a series. Shelf bars organize several shelves.
- **Favorites**: Tap the heart to keep favorite or frequent reads in one quick-access list. No group is required.
- **Bookmarks**: Manually mark a page, or a chapter in EPUB. Open it from Bookmarks to return to that location.
- **Recent reads**: Automatically remembers your progress so you can continue without adding a bookmark.

</details>

<details>
<summary>How do I add comics to a shelf?</summary>

Find the comic in Library, then choose a shelf. Create one when prompted if you do not have a suitable shelf. Open Shelves to find it later.

**Windows**: Right-click the comic card → Add to shelf → choose a shelf, or choose Create shelf and add.

**macOS**: Right-click the comic card → Add to shelf → choose a shelf, or choose Create shelf and add.

**Android**: Long-press the comic card in Library → Add to shelf → choose an existing shelf or create a new one.

</details>

<details>
<summary>How do I add or remove a favorite?</summary>

Tap or click the heart on a comic card. A highlighted heart means it is saved; press it again to remove it. Find these comics in Favorites. This does not download, copy or move files. In Favorites, choose Manual order or sort by title, modified time, type or reading progress from the sort menu (under Display options on mobile). Switching views does not change Library sorting and preserves Manual order, which returns on restart. Dragging a favorite or moving it to the top or bottom saves the resulting order and switches back to Manual order on success.

**Android**: On Android, the favorite heart is at the top right in both grid and list views.

</details>

<details>
<summary>How do I bookmark a page and return to it?</summary>

Open a comic and go to the page you want to keep. Press the bookmark icon in the reading toolbar; a highlighted icon means it is saved. Press it again to remove it. Open the card in Bookmarks to return to that location. EPUB bookmarks mark the current chapter. In Bookmarks, choose Book and page, Title Z–A, or Modified time from the sort menu (under Display options on mobile). Books are sorted by title, then by path if titles match, with each book grouped in page or chapter order. Switching views preserves Manual order, which returns on restart. Dragging a bookmark or moving it to the top or bottom saves the resulting order and switches back to Manual order on success.

**Windows**: If the toolbar is hidden, move the mouse to the top or bottom. Double-click a card in Bookmarks to open it.

**macOS**: If the toolbar is hidden, move the mouse to the top or bottom. Double-click a card in Bookmarks to open it.

**Android**: If the toolbar is hidden, tap the center of the screen. Tap a card in Bookmarks to open it.

</details>

<details>
<summary>Why do different images create only one favorite?</summary>

An image folder is treated as one comic. Favoriting an image saves its containing folder, so other images in the same folder do not create duplicate favorites. Adding it to a shelf also uses that image folder. To keep a particular page, open it and add a bookmark.

</details>

<details>
<summary>Why can a supported WebP image have no cover?</summary>

WebP images can be read, but opening the original and generating its cover are separate steps. If the original opens but the cover is blank, the issue is cover generation or compatibility, not a lack of WebP support. Some large WebP images can currently be affected. Report the app version and image dimensions, and keep the original sample.

</details>

<details>
<summary>Why is a comic missing from the list?</summary>

Clear search and tag filters, check the current folder, then refresh. Restore the index for hidden files. If files moved or Android access expired, check paths and permissions.

</details>

<details>
<summary>Missing tools or no double-page spread?</summary>

**Windows**: Move the mouse to the top or bottom to reveal tools, or adjust auto-hide. For double pages, check window width, spread detection and vertical panorama.

**macOS**: Move the mouse to the top or bottom to reveal tools, or adjust auto-hide. For double pages, check window width, spread detection and vertical panorama.

**Android**: Tap the center for tools. For double pages, check screen width, spread detection and vertical panorama.

</details>

<details>
<summary>Does clearing cache remove progress?</summary>

No. Cache speeds up loading; clearing it does not remove comics or progress and may trigger regeneration. Start with default performance settings; set preload to 0 to disable it.

</details>

<details>
<summary>How do I update and back up?</summary>

Back up comic files separately from app records. Comic downloading and cross-device cloud sync are not built in.

**Windows**: Close the app and back up %APPDATA%\OmiComic. For portable updates, fully extract the new ZIP and run its EXE; local records are retained.

**macOS**: Close the app and back up %APPDATA%\OmiComic. For portable updates, fully extract the new ZIP and run its EXE; local records are retained.

**Android**: Install the new APK with the original signing key over the existing app to retain data; do not uninstall first.

</details>
