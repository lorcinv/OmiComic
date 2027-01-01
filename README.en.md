<div align="center">
  <img src="resources/icon.png" width="112" height="112" alt="OmiComic">
  <h1>OmiComic</h1>
  <p><strong>Organize your comics. Pick up where you left off.</strong></p>
  <p><a href="README.md">简体中文</a> · <strong>English</strong> · <a href="README.ja.md">日本語</a></p>
  <p>
    <a href="https://github.com/lorcinv/OmiComic/releases/latest"><img src="https://img.shields.io/github/v/release/lorcinv/OmiComic?label=release&amp;color=4b7c88" alt="Latest release"></a>
    <a href="https://github.com/lorcinv/OmiComic/stargazers"><img src="https://img.shields.io/github/stars/lorcinv/OmiComic?label=stars&amp;color=7a8a7e" alt="GitHub Stars"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-68776b" alt="GPL-3.0-only"></a>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Android-65758b" alt="Available for Windows, macOS and Android">
  </p>
  <p><em>If you find this helpful, please give it a STAR (☆ ω ☆)</em></p>
  <p><a href="#download">Download</a> · <a href="#video-demo">Video demo</a> · <a href="#features">Features</a> · <a href="docs/support.md">Support the author</a></p>
</div>

<br>

OmiComic is a local comic reader for Windows, macOS and Android built for fast startup and distraction-free reading, helping you organize your collection and jump right back to where you left off.

## Download

The latest version is **1.2.30** for Windows and Android, and **1.2.29** for Apple Silicon and Intel Mac.

| Platform | Package |
| --- | --- |
| Windows x64 | [Installer · EXE](https://github.com/lorcinv/OmiComic/releases/download/v1.2.30/OmiComic-Setup-1.2.30-x64.exe) · [Portable · ZIP](https://github.com/lorcinv/OmiComic/releases/download/v1.2.30/OmiComic-Portable-1.2.30-x64.zip) |
| Android 8.0+ | [OmiComic 1.2.30 · APK](https://github.com/lorcinv/OmiComic/releases/download/v1.2.30/OmiComic-1.2.30-android.apk) |
| macOS · Apple Silicon (M-series, arm64) | [1.2.29 · ZIP](https://github.com/lorcinv/OmiComic/releases/download/v1.2.29/OmiComic-1.2.29-mac-arm64.zip) |
| macOS · Intel (x64) | [1.2.29 · ZIP](https://github.com/lorcinv/OmiComic/releases/download/v1.2.29/OmiComic-1.2.29-mac-x64.zip) |

- **Windows**: run the EXE to install, or extract the entire portable ZIP and run `OmiComic.exe`.
- **Android**: install the APK to install or update in place.
- **macOS**: choose Apple Silicon for M-series chips or Intel for Intel processors ([choose your version](docs/APPLE.md#mac-download)); packages are unsigned and not notarized—see [installation and first launch](docs/APPLE.md#mac-install).

> [!TIP]
> **What’s new in 1.2.30**　Unified 1.2.30 release for Windows and Android: eliminates the first-turn black flash after opening large comics (PC finishes offscreen `needsViewport` drawing before swapping, skips placeholder sampling for >32 MP JPEGs, starts immediate-next-spread warmup sooner, and adds a 240 ms readiness wait for >12 MP panorama turns; Android warms the immediate next spread during the entry slide and clears the first-frame 65 ms grace window). Also adds an isolated ultra-large static image path (400 MP / 65536 px / 256 MiB, animations capped at 100 MP), raises the PDF limit to 8 GiB with bounded LRU sparse chunk buffers (256 MiB desktop, 64 MiB Android fallback) plus 64-bit `long` Android range reads, and smooths panorama tail deceleration on both platforms (with notched-wheel gliding on PC and steadier entry gather / drag-start response on Android). Apple Silicon and Intel Mac stay on 1.2.29. [Release notes](docs/releases/v1.2.30.md) · [Version history](docs/releases/README.en.md)

## Video demo

https://github.com/user-attachments/assets/fd510975-c555-45ca-9d2b-286f09397135

[▶ Watch the demo on Bilibili (Chinese)](https://www.bilibili.com/video/BV17QnU6sE2L/)

## Features

- **Direct local format support**: open image folders, individual images, ZIP/CBZ, RAR/CBR, 7z/CB7, PDF, EPUB and DRM-free MOBI/AZW3, with animated GIF, WebP and APNG playback.
- **Effortless library organization**: manage your collection with bookshelves, categories, tags, favorites, bookmarks and fast search by title, tags or description.
- **Flexible reading modes**: switch between single-page, double-page, panorama, immersive and auto reading, with wide-spread splitting, chapter navigation and real-time image adjustments.
- **Seamless resume and backup**: reading progress is saved automatically for instant resume from Home, with JSON backup export and import across reinstalls or devices.
- **Themes and languages**: choose Mist, Nord, Sand or Night (with optional system light/dark following), available in Simplified Chinese, English and Japanese.

## Windows

Browse and organize a full comic library with controls tailored for mouse and keyboard.

<table>
<tr>
<td width="50%" valign="top">
<h3>Bookshelves</h3>
<p>Create shelves for a series, artist or reading plan and group them into categories. Drag cards with the middle mouse button to reorder.</p>
<a href="docs/images/v1.1.36/windows-shelves.png"><img src="docs/images/v1.1.36/windows-shelves.png" width="100%" alt="Bookshelves"></a>
</td>
<td width="50%" valign="top">
<h3>Reader</h3>
<p>Read in double-page, fit-to-window, panorama or immersive mode. Jump with the progress rail and fine-tune brightness, contrast and image effects in real time.</p>
<a href="docs/images/v1.1.36/windows-reader.png"><img src="docs/images/v1.1.36/windows-reader.png" width="100%" alt="Reader"></a>
</td>
</tr>
</table>

<details>
<summary>More about Windows: home, library, tags, details and settings</summary>

<table>
<tr>
<td width="50%" valign="top">
<h3>Home</h3>
<p>Recent books display covers, page numbers and progress. Double-click a cover or click Continue reading on hover to resume.</p>
<a href="docs/images/v1.1.40/windows-home.png"><img src="docs/images/v1.1.40/windows-home.png" width="100%" alt="Home"></a>
</td>
<td width="50%" valign="top">
<h3>Library</h3>
<p>Add multiple comic folders, browse as a cover grid or list, and locate books by name, tags or description.</p>
<a href="docs/images/v1.1.36/windows-library.png"><img src="docs/images/v1.1.36/windows-library.png" width="100%" alt="Library"></a>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Tag filters</h3>
<p>Filter tags with fuzzy or exact matching, and manage or clean up tags in the same panel.</p>
<a href="docs/images/v1.1.36/windows-tags.png"><img src="docs/images/v1.1.36/windows-tags.png" width="100%" alt="Tag filters"></a>
</td>
<td width="50%" valign="top">
<h3>Comic details</h3>
<p>View the cover, progress, tags, description and page thumbnails. Double-click the description to edit or a thumbnail to jump straight to that page.</p>
<a href="docs/images/v1.1.36/windows-detail.png"><img src="docs/images/v1.1.36/windows-detail.png" width="100%" alt="Comic details"></a>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Settings</h3>
<p>Customize themes, text size, reading preferences, image caching and preloading, with optional system theme following.</p>
<a href="docs/images/v1.1.36/windows-settings.png"><img src="docs/images/v1.1.36/windows-settings.png" width="100%" alt="Settings"></a>
</td>
<td width="50%" valign="top">
<h3>About OmiComic</h3>
<p>Check the current version, project homepage and built-in guide with collapsible sections and offline search.</p>
<a href="docs/images/v1.1.40/windows-about.png"><img src="docs/images/v1.1.40/windows-about.png" width="100%" alt="About OmiComic"></a>
</td>
</tr>
</table>

</details>

## macOS

Shares the full Windows format support, library management and reading tools, paired with native window controls, Command shortcuts (`⌘ + K` search, `⌘ + wheel` zoom) and Dock reopening after closing the window.

Unzip the archive and drag OmiComic into Applications; see the [Mac installation guide](docs/APPLE.md) or the in-app guide for first-launch instructions and shortcuts.

## Android

Designed around touch controls, moving smoothly from folder browsing to full-screen reading with one hand.

<table>
<tr>
<td width="50%" valign="top">
<h3>Bookshelves</h3>
<p>Group comics by reading plans, long-press to select or reorder items, and organize shelves with categories.</p>
<p align="center"><a href="docs/images/v1.1.36/android-shelves.png"><img src="docs/images/v1.1.36/android-shelves.png" height="440" alt="Bookshelves"></a></p>
</td>
<td width="50%" valign="top">
<h3>Reader</h3>
<p>Tap the center to reveal controls. Turn pages with swipes or volume keys, pinch to zoom, or use auto reading.</p>
<p align="center"><a href="docs/images/v1.1.36/android-reader.png"><img src="docs/images/v1.1.36/android-reader.png" height="440" alt="Reader"></a></p>
</td>
</tr>
</table>

<details>
<summary>More about Android: home, library, folders, details and settings</summary>

<table>
<tr>
<td width="50%" valign="top">
<h3>Home</h3>
<p>Recent books show covers and progress—tap to resume, or switch to the library and settings from the bottom bar.</p>
<p align="center"><a href="docs/images/v1.1.36/android-home.png"><img src="docs/images/v1.1.36/android-home.png" height="440" alt="Home"></a></p>
</td>
<td width="50%" valign="top">
<h3>Library</h3>
<p>Switch between Library, Shelves, Favorites, Bookmarks and Recent, with independent grid or list layouts per view.</p>
<p align="center"><a href="docs/images/v1.1.36/android-library.png"><img src="docs/images/v1.1.36/android-library.png" height="440" alt="Library"></a></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Folder browser</h3>
<p>Navigate comic folders from the side drawer, add new folders or open an individual file anytime.</p>
<p align="center"><a href="docs/images/v1.1.36/android-folders.png"><img src="docs/images/v1.1.36/android-folders.png" height="440" alt="Folder browser"></a></p>
</td>
<td width="50%" valign="top">
<h3>Comic details</h3>
<p>View the cover, tags, description and page previews, and start reading from any page you want.</p>
<p align="center"><a href="docs/images/v1.1.36/android-detail.png"><img src="docs/images/v1.1.36/android-detail.png" height="440" alt="Comic details"></a></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Settings</h3>
<p>Keep separate layouts for each view, and customize language, theme, reading modes and cache size.</p>
<p align="center"><a href="docs/images/v1.1.36/android-settings.png"><img src="docs/images/v1.1.36/android-settings.png" height="440" alt="Settings"></a></p>
</td>
<td width="50%" valign="top">
<h3>About OmiComic</h3>
<p>View the app overview, current version and GitHub project page.</p>
<p align="center"><a href="docs/images/v1.1.36/android-about.png"><img src="docs/images/v1.1.36/android-about.png" height="440" alt="About OmiComic"></a></p>
</td>
</tr>
</table>

</details>

## [Support the author](docs/support.md)

If OmiComic has been helpful, you can support the authorヽ(✿ﾟ▽ﾟ)ノ

## More

[User guide](docs/USER_GUIDE.en.md) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/lorcinv/OmiComic/issues) · [Previous releases](docs/releases/README.en.md)

## License

OmiComic's original program code is licensed under the **GNU General Public License version 3 only (GPL-3.0-only)**; see [LICENSE](LICENSE). Third-party components retain their own licenses. The source and licensing details for the earlier home illustration (removed in 1.1.40) are documented in [Asset credits](ASSET_CREDITS.md).
