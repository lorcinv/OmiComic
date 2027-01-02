// UI text only; filenames, tags and notes are never translated.
export const messages: Record<string, readonly [string, string]> = {
  "跨页拆分": ["Split wide pages", "横長ページを分割"],
  "旋转": ["Rotate", "回転"],
  "旋转角度": ["Rotation angle", "回転角度"],
  "旋转预设": ["Rotation presets", "回転プリセット"],
  "重置旋转": ["Reset rotation", "回転をリセット"],
  "锁定旋转": ["Lock rotation", "回転をロック"],
  "类型升序": ["Type A–Z", "種類昇順"],
  "类型降序": ["Type Z–A", "種類降順"],
  "已读进度升序": ["Progress low–high", "読書進捗昇順"],
  "已读进度降序": ["Progress high–low", "読書進捗降順"],
  "阅读状态": ["Reading status", "読書状態"],
  "只看已读": ["Read only", "既読のみ"],
  "隐藏已读": ["Hide read", "既読を隠す"],
  "已读判定进度": ["Mark read at progress", "既読とみなす進捗"],
  "已选 {0} 本": ["{0} selected", "{0} 件選択"],
  "已选 {0} 项": ["{0} selected", "{0} 件選択"],
  "所选漫画暂无共同标签": ["No common tags across selected comics", "選択中のコミックに共通のタグがありません"],
  "适应方式": ["Page fit", "表示サイズ"],
  "仅图片和 PDF 的普通单页模式可用": ["Available for images and PDFs in single-page mode without continuous scrolling", "画像・PDF の通常の単ページ表示で利用できます"],
  "OmiComic（Omi）是一款本地漫画阅读器，让收藏、整理和阅读回到简单、专注的体验。": ["OmiComic (Omi) is a local comic reader that keeps collecting, organizing and reading simple and focused.", "OmiComic（Omi）は、コレクションの整理と読書に集中できるローカル漫画リーダーです。"],
  "发现新版本 {0}": ["Version {0} is available", "バージョン {0} が利用できます"],
  "查看更新与下载": ["Release notes and downloads", "更新内容とダウンロード"],
  "正在检查更新…": ["Checking for updates…", "更新を確認中…"],
  "检查更新": ["Check for updates", "更新を確認"],
  "有新版本时提醒，由你选择下载。": ["Get notified of new versions and choose when to download.", "新しいバージョンをお知らせします。ダウンロードは任意です。"],
  "暂时无法检查更新，请检查网络后重试。": ["Could not check for updates. Check your connection and try again.", "更新を確認できません。接続を確認して再試行してください。"],
  "当前已是此平台的最新版本。": ["You have the latest version for this platform.", "このプラットフォームの最新バージョンです。"],
  "此平台暂未发布可安装的更新包。": ["No installable update is available for this platform yet.", "このプラットフォーム用の更新パッケージはまだ公開されていません。"],
  "版本更新": ["Version update", "バージョン更新"],
  "稍后": ["Later", "後で"],
  "尺寸 {0} / {1}": ["Size {0} of {1}", "サイズ {0} / {1}"],
  "双击放大画面": ["Double-tap to zoom the image", "ダブルタップで画像を拡大"],
  "关闭后，点击翻页无需等待，仍可双指缩放。": ["Turn off to turn pages without a tap delay. Pinch to zoom remains available.", "オフにするとタップ後すぐにページを送ります。ピンチ操作による拡大・縮小は引き続き使えます。"],
  "跟随系统主题": ["Follow system theme", "システムのテーマに合わせる"],
  "日间配色": ["Daytime palette", "ライトモードの配色"],
  "；深色模式自动使用夜色。": ["; dark mode automatically uses Night.", "。ダークモードでは夜色に切り替わります。"],
  "安全与备份": ["Safety and backup", "確認とバックアップ"],
  "删除确认、数据导出与导入": ["Deletion confirmation, data export and import", "削除の確認・データの書き出しと読み込み"],
  "导出阅读进度、收藏、书签、书架、标签、备注和设置。": ["Export reading progress, favorites, bookmarks, shelves, tags, notes and settings.", "読書の進捗、お気に入り、しおり、本棚、タグ、メモ、設定を書き出します。"],
  "导入OmiComic数据": ["Import OmiComic data", "OmiComic のデータを読み込む"],
  "所在目录无法打开。": ["Cannot open the containing folder.", "保存先のフォルダーを開けません。"],
  "目录匹配": ["Folder matching", "フォルダーの照合"],
  "已自动查找原目录和本机资源库。唯一对应的目录会自动匹配，未匹配的目录可手动选择，也可保留记录后再处理。": ["Original paths and local libraries were checked automatically. Unique matches are filled in; unmatched folders can be chosen manually or left for later.", "元のパスと端末のライブラリを自動で確認しました。一意に対応するフォルダーは自動設定され、未対応のものは手動で選択するか後で処理できます。"],
  "数据管理": ["Data management", "データ管理"],
  "导出、导入与恢复备份": ["Export, import and restore backups", "バックアップの書き出し・読み込み・復元"],
  "导出数据": ["Export data", "データを書き出す"],
  "导入数据": ["Import data", "データを読み込む"],
  "导入预览": ["Import preview", "読み込みプレビュー"],
  "导入方式": ["Import mode", "読み込み方法"],
  "合并现有记录": ["Merge with existing records", "既存の記録に統合"],
  "替换现有记录": ["Replace existing records", "既存の記録を置き換え"],
  "相同记录冲突时": ["When records conflict", "記録が競合した場合"],
  "保留本机记录": ["Keep local records", "この端末の記録を保持"],
  "采用导入记录": ["Use imported records", "読み込む記録を使用"],
  "同时导入软件设置": ["Include app settings", "アプリ設定も読み込む"],
  "目录配对": ["Match folders", "フォルダーの対応付け"],
  "目录外记录": ["External references", "ライブラリ外の記録"],
  "选择目录": ["Choose folder", "フォルダーを選択"],
  "清除目录配对": ["Clear folder match", "対応付けを解除"],
  "沿用原路径": ["Keep original path", "元のパスを使用"],
  "未配对，保留为待匹配记录": ["Unmatched; keep for later matching", "未対応・後で対応付ける記録として保持"],
  "确认导入": ["Confirm import", "読み込みを確定"],
  "导入前备份": ["Pre-import backup", "読み込み前のバックアップ"],
  "恢复导入前数据": ["Restore pre-import data", "読み込み前のデータに復元"],
  "确认恢复": ["Confirm restore", "復元を確定"],
  "已恢复导入前数据。": ["Pre-import data restored.", "読み込み前のデータを復元しました。"],
  "数据备份已导出。": ["Data backup exported.", "データのバックアップを書き出しました。"],
  "数据已导入，导入前的记录已自动备份。": ["Data imported. The previous records were backed up automatically.", "データを読み込み、以前の記録を自動でバックアップしました。"],
  "数据操作失败，请重试。": ["Data operation failed. Please try again.", "データの操作に失敗しました。もう一度お試しください。"],
  "快速标签": ["Quick tags", "クイックタグ"],
  "关闭快速标签": ["Close quick tags", "クイックタグを閉じる"],
  "已有标签": ["Assigned tags", "設定済みのタグ"],
  "可用标签": ["Available tags", "追加できるタグ"],
  "这本漫画还没有标签": ["This comic has no tags yet.", "この漫画にはまだタグがありません"],
  "所有标签都已加入": ["All tags are assigned.", "すべてのタグを追加済みです"],
  "暂无可用标签，请先在标签编辑中添加": ["No tags available. Add tags in the tag editor first.", "追加できるタグがありません。タグ編集で先に追加してください"],
  "加入": ["Add", "追加"],
  "移出": ["Remove", "外す"],
  "拖动标签排序，点击选择": ["Drag to reorder; click to select", "ドラッグで並べ替え、タップで選択"],
  "标签联想": ["Tag suggestions", "タグ候補"],
  "已添加": ["Already added", "追加済み"],
  "备份阅读进度、收藏、书签、书架、标签、备注和设置。不包含漫画原文件、缓存和自定义首页图案。": ["Back up progress, favorites, bookmarks, shelves, tags, notes and settings. Comic files, caches and custom home artwork are excluded.", "進捗・お気に入り・しおり・本棚・タグ・メモ・設定をバックアップします。漫画ファイル、キャッシュ、ホーム画面のカスタム画像は含まれません。"],
  "导入或恢复完成后会重新载入书库。": ["The library reloads after import or restore.", "読み込みまたは復元後にライブラリを再読み込みします。"],
  "跨平台只导入通用设置，保留本机显示、操作和性能设置。": ["Across platforms, only shared settings are imported; local display, controls and performance settings are retained.", "別のプラットフォームからは共通設定のみ読み込み、端末の表示・操作・パフォーマンス設定を保持します。"],
  "替换将覆盖当前进度、收藏、书签和书架。可使用导入前备份恢复。": ["Replacement overwrites current progress, favorites, bookmarks and shelves. You can restore the pre-import backup.", "置き換えると現在の進捗・お気に入り・しおり・本棚を上書きします。読み込み前のバックアップから復元できます。"],
  "恢复后将回到上次导入前，导入之后新增或修改的记录会被覆盖。": ["Restoring returns to the state before the last import and overwrites records added or changed since then.", "最後の読み込み前の状態に戻し、その後に追加・変更した記録を上書きします。"],
  "请选择这台设备上的对应目录，内部文件名和目录结构应保持一致。未配对的记录仍会保留，之后可重新导入并配对。": ["Choose the matching folder on this device, keeping filenames and subfolders identical. Unmatched records are retained; import again to match them later.", "この端末の対応するフォルダーを選択してください。ファイル名と内部構成は同じにしてください。未対応の記録は保持され、後で再度読み込んで対応付けできます。"],
  "原路径未变化时可直接导入；漫画目录移动后，请选择新的对应目录。": ["Import directly if paths are unchanged. If comics have moved, choose the new matching folders.", "パスが変わっていなければそのまま読み込めます。漫画を移動した場合は新しい対応フォルダーを選択してください。"],
  "书架分类滚动条": ["Bookshelf category scrollbar", "本棚カテゴリのスクロールバー"],
  "书架滚动条": ["Bookshelf scrollbar", "本棚のスクロールバー"],
  "没有匹配的书架分类。": ["No matching bookshelf categories.", "一致する本棚カテゴリがありません。"],
  "当前书架分类暂无可加入的书架。": ["This category has no bookshelves yet.", "このカテゴリには追加先の本棚がありません。"],
  "所选文件夹中没有可加入书架的资源。": ["No readable books were found in the selected folder.", "選択したフォルダーに本棚へ追加できる本がありません。"],
  "文件夹层级或数量过多，请分批加入书架。": ["Too many folders or nested levels. Add them in smaller batches.", "フォルダー数または階層が多すぎます。分けて本棚に追加してください。"],
  "书架保存失败，请重试。": ["Could not save the bookshelf. Please try again.", "本棚を保存できませんでした。もう一度お試しください。"],
  "文件夹读取失败，请重试。": ["Could not read the folder. Please try again.", "フォルダーを読み込めませんでした。もう一度お試しください。"],
  "文档读取中断，请重新打开。": ["The document read was interrupted. Open it again.", "文書の読み込みが中断されました。開き直してください。"],
  "文档读取失败，请重新打开。": ["Could not read the document. Open it again.", "文書を読み込めませんでした。開き直してください。"],
  "重试此页": ["Retry this page", "このページを再読み込み"],
  "本页图片读取失败，请重试。": ["Could not read this page's image. Please retry.", "このページの画像を読み込めませんでした。再試行してください。"],
  "本页使用的 EPUB 图片格式暂不支持。": ["This page uses an EPUB image format that is not supported yet.", "このページで使用されている EPUB 画像形式にはまだ対応していません。"],
  "全景点击翻页": ["Tap to turn pages in panorama", "パノラマでタップしてページ送り"],
  "缩放比例": ["Zoom level", "拡大率"],
  "松开添加到资源库": ["Drop to add to library", "ドロップしてライブラリに追加"],
  "每次拖入一个文件夹": ["Drag one folder at a time", "フォルダーを一つずつドラッグ"],
  "请每次拖入一个文件夹。": ["Please drop one folder at a time.", "フォルダーを一つずつドロップしてください。"],
  "目录正在添加，请稍候。": ["Adding the folder. Please wait.", "フォルダーを追加しています。お待ちください。"],
  "该目录已在资源库中。": ["This folder is already in your library.", "このフォルダーは追加済みです。"],
  "目录已加入资源库。": ["Folder added to library.", "ライブラリにフォルダーを追加しました。"],
  "请从文件管理器拖入单个文件夹。": ["Drag a single folder from your file manager.", "ファイル管理アプリからフォルダーを一つドラッグしてください。"],
  "请拖入单个文件夹，文件请使用“打开文件”。": ["Drop a single folder. For files, use Open file.", "フォルダーを一つドロップしてください。ファイルは「ファイルを開く」を使用します。"],
  "目录添加失败，请检查文件夹是否存在并且可以访问。": ["Could not add the folder. Check that it exists and is accessible.", "フォルダーを追加できません。存在することとアクセス権を確認してください。"],
  "显示主界面": ["Show home screen", "ホーム画面を表示"],
  "多条件匹配方式": ["Condition matching", "条件の一致"],
  "任一条件": ["Any condition", "いずれかの条件"],
  "全部条件": ["All conditions", "すべての条件"],
  "空格分隔搜索条件": ["Space-separated conditions", "空白で検索条件を区切る"],
  "默认保留关键词中的空格。开启后，空格分隔的条件必须同时满足。": ["Spaces stay in keywords by default. When enabled, every space-separated condition must match.", "既定ではキーワード内の空白を保ちます。有効にすると空白で区切ったすべての条件に一致する必要があります。"],
  "逗号分隔条件；| 表示满足任一条件。此设置也控制多个标签的筛选关系。": ["Separate conditions with commas; | always means OR. This setting also controls multiple selected tags.", "条件はカンマで区切り、| は常にいずれかの条件を意味します。この設定は複数タグの絞り込みにも適用されます。"],
  "随机": ["Random", "ランダム"],
  "随机阅读": ["Random browsing", "ランダム表示"],
  "重随机": ["Shuffle again", "再シャッフル"],
  "正在重随机…": ["Shuffling…", "再シャッフル中…"],
  "随机排序": ["Random order", "ランダム順"],
  "正在补全资源清单…": ["Discovering comics…", "漫画を検索中…"],
  "发现漫画后立即显示，完整范围会继续补全。": ["Known comics appear immediately while discovery continues.", "見つかった漫画から表示し、残りの範囲を引き続き検索します。"],
  "正在扫描资源库…": ["Scanning library…", "ライブラリを走査中…"],
  "暂无可随机阅读的资源": ["No comics available for random browsing", "ランダム表示できる漫画がありません"],
  "已扫描 {0} 个目录": ["Scanned {0} folders", "{0} 個のフォルダーを走査済み"],
  "至少需要保留一个书架分类。": ["Keep at least one bookshelf category.", "本棚の分類は少なくとも一つ必要です。"],
  "页面排序、自动阅读与工具栏": ["Page order, auto-reading and controls", "ページ順・自動読書・ツールバー"],
  "内存缓存、预加载与并发": ["Memory cache, preloading and concurrency", "メモリキャッシュ・先読み・並列処理"],
  "操作说明": ["User guide", "操作ガイド"],
  "版本、介绍与操作说明": ["Version, introduction and user guide", "バージョン・紹介・操作ガイド"],
  "按钮功能、快捷键与手机手势": ["Controls, shortcuts and touch gestures", "ボタン・ショートカット・タッチ操作"],
  "主页看板娘": ["Home mascot", "ホーム画面の看板娘"],
  "裁剪主页看板娘": ["Crop home mascot", "ホーム画面の看板娘をトリミング"],
  "主页看板娘预览": ["Home mascot preview", "ホーム画面の看板娘プレビュー"],
  "默认看板娘": ["Default mascot", "既定の看板娘"],
  "主页看板娘保存失败，请重试。": ["Could not save the home mascot. Please try again.", "ホーム画面の看板娘を保存できませんでした。もう一度お試しください。"],
  "Omi 抱着小 Omi 坐在漫画书上": ["Omi holding a little Omi, sitting on comic books", "小さな Omi を抱いて漫画本に座る Omi"],
  "版本、介绍与项目主页": ["Version, introduction and project", "バージョン・紹介・プロジェクト"],
  "项目主页 · GitHub": ["Project · GitHub", "プロジェクト · GitHub"],
  "OmiComic（Omi）是一款面向 Windows 和 Android 的本地漫画阅读器，让收藏、整理和阅读回到简单、专注的体验。": ["OmiComic (Omi) is a local comic reader for Windows and Android, designed to make collecting, organizing and reading simple and focused.", "OmiComic（Omi）は Windows と Android 向けのローカル漫画リーダーです。コレクションの整理から読書まで、シンプルで集中できる使い心地を目指しています。"],
  "打开设备中的图片文件夹、ZIP／RAR／7z 压缩包、PDF 或 EPUB，离线阅读自己的收藏。用书架、收藏和标签整理资源，用书签和阅读进度接着上次的位置读下去。": ["Open image folders, ZIP/RAR/7z archives, PDFs or EPUBs stored on your device and read your collection offline. Organize it with bookshelves, favorites and tags, then pick up where you left off with bookmarks and saved reading progress.", "端末内の画像フォルダー、ZIP／RAR／7z、PDF、EPUB を開いて、オフラインで読めます。本棚・お気に入り・タグで整理し、しおりと読書履歴で続きから読み始められます。"],
  "单页、双页、全景、沉浸和自动阅读适应不同的阅读习惯。配色、字号和阅读方式可以自行调整，界面支持简体中文、English 和日本語。": ["Choose single-page, double-page, panorama, immersive or automatic reading. Customize the theme, text size and reading preferences. The interface supports Simplified Chinese, English and Japanese.", "単ページ・見開き・パノラマ・没入・自動読書に対応。テーマ、文字サイズ、読み方を調整でき、UI は簡体字中国語・English・日本語に対応しています。"],
  "主界面图案": ["Home artwork", "ホーム画面の画像"],
  "裁剪主界面图案": ["Crop home artwork", "ホーム画像をトリミング"],
  "调整裁剪": ["Adjust crop", "トリミングを調整"],
  "关闭裁剪": ["Close crop", "トリミングを閉じる"],
  "裁剪区域": ["Crop area", "トリミング範囲"],
  "首页效果预览": ["Home preview", "ホームでの表示"],
  "裁剪原图": ["Source image", "元の画像"],
  "羽化效果预览": ["Feathered preview", "ぼかし効果のプレビュー"],
  "拖动图片调整位置": ["Drag the image to reposition", "画像をドラッグして位置を調整"],
  "裁剪比例": ["Crop ratio", "縦横比"],
  "原比例": ["Original ratio", "元の比率"],
  "裁剪宽度": ["Crop width", "トリミング幅"],
  "裁剪高度": ["Crop height", "トリミング高さ"],
  "宽度": ["Width", "幅"],
  "高度": ["Height", "高さ"],
  "缩放": ["Zoom", "ズーム"],
  "图片缩放": ["Image zoom", "画像のズーム"],
  "保存图案": ["Save artwork", "画像を保存"],
  "图片无法读取，请重新选择。": ["Could not read the image. Please choose another.", "画像を読み込めません。別の画像を選択してください。"],
  "图案保存失败，请检查裁剪范围后重试。": ["Could not save the artwork. Check the crop and retry.", "画像を保存できません。範囲を確認して再試行してください。"],
  "资源库目录信息无效。": ["Invalid library folder information.", "ライブラリフォルダーの情報が無効です。"],
  "资源库目录保存失败。": ["Could not save the library folder.", "ライブラリフォルダーを保存できませんでした。"],
  "资源库目录路径无效。": ["Invalid library folder path.", "ライブラリフォルダーのパスが無効です。"],
  "资源库目录移除失败，未删除任何真实漫画文件。": ["Could not remove the library folder. No comic files were deleted.", "ライブラリフォルダーを削除できませんでした。漫画ファイルは削除されていません。"],
  "资源库目录移除失败，请稍后重试。": ["Could not remove the library folder. Try again later.", "ライブラリフォルダーを削除できませんでした。後でもう一度お試しください。"],
  "最近阅读记录读取失败。": ["Could not load recent reading history.", "最近の読書履歴を読み込めませんでした。"],
  "最近阅读记录标识无效。": ["Invalid recent reading record.", "最近の読書記録が無効です。"],
  "最近阅读记录删除失败。": ["Could not delete the recent reading record.", "最近の読書記録を削除できませんでした。"],
  "最近阅读的资源不存在或无法访问。": ["The recently read resource is missing or inaccessible.", "最近読んだリソースが見つからないか、アクセスできません。"],
  "不能对资源库目录执行此操作，请选择目录中的具体漫画。": ["This action cannot be applied to a library folder. Select a comic inside it.", "ライブラリフォルダーにはこの操作を実行できません。フォルダー内の漫画を選択してください。"],
  "主界面图案预览": ["Home artwork preview", "ホーム画像のプレビュー"],
  "默认图案": ["Default artwork", "既定の画像"],
  "选择图片": ["Choose image", "画像を選択"],
  "主界面图案保存失败，请重试。": ["Could not save the home artwork. Please try again.", "ホーム画像を保存できませんでした。もう一度お試しください。"],
  "恢复默认图案失败，请重试。": ["Could not restore the default artwork. Please try again.", "既定の画像に戻せませんでした。もう一度お試しください。"],
  "请选择 20 MB 以内的图片。": ["Choose an image no larger than 20 MB.", "20 MB 以下の画像を選択してください。"],
  "图片无法读取或尺寸过大，请换一张图片。": ["The image cannot be read or is too large. Choose another image.", "画像を読み込めないか、サイズが大きすぎます。別の画像を選択してください。"],
  "手动顺序": ["Manual order", "手動順"],
  "作品与页码": ["Book and page", "作品・ページ順"],
  "已置顶书签。": ["Bookmark moved to the top.", "しおりを先頭に移動しました。"],
  "已置底书签。": ["Bookmark moved to the bottom.", "しおりを末尾に移動しました。"],
  "已置顶收藏。": ["Favorite moved to the top.", "お気に入りを先頭に移動しました。"],
  "已置底收藏。": ["Favorite moved to the bottom.", "お気に入りを末尾に移動しました。"],
  "全局字号": ["Global text size", "全体の文字サイズ"],
  "减小{0}": ["Decrease {0}", "{0}を小さく"],
  "增大{0}": ["Increase {0}", "{0}を大きく"],
  "雾灰": ["Mist gray", "ミストグレー"],
  "冷白底色 · 浅灰蓝按钮": ["Cool white · Pale blue-gray controls", "冷たい白 · 淡い青灰色のボタン"],
  "上/下一篇按钮透明度": ["Previous/next book button opacity", "前の作品・次の作品ボタンの不透明度"],
  "共 {0} {1}": ["{0} {1}", "全 {0} {1}"],
  "点击从该页阅读": ["Tap to read from this page","タップしてこのページから読む"],
  "单击选择，双击从该页阅读": ["Click to select, double-click to read","クリックで選択、ダブルクリックで読む"],
  "文件": ["files","ファイル"],
  "记录": ["history","履歴"],
  "纵向自动适应宽度": ["vertical fit to width","縦方向・幅に合わせる"],
  "横向自动适应高度": ["horizontal fit to height","横方向・高さに合わせる"],
  "柔白底色 · 柔和雾蓝": ["Soft white · Mist blue","柔らかな白 · ミストブルー"],
  "冰雪蓝灰 · 静谧冷色": ["Icy blue-gray · Cool tones","氷の青灰色 · 落ち着いた寒色"],
  "米白暖灰 · 纸张质感": ["Warm off-white · Paper tones","暖かな生成り · 紙の色合い"],
  "深蓝灰底 · 柔和暗色": ["Deep blue-gray · Soft dark tones","深い青灰色 · 柔らかなダーク色"],
  "{0} 文件夹": ["{0} folders","フォルダー {0}"],
  "{0} 文档": ["{0} documents","文書 {0}"],
  "{0} 图片": ["{0} images","画像 {0}"],
  " · 共 {0} {1}": [" · {0} {1}"," · 全 {0} {1}"],
  " · 更新于 {0}": [" · Updated {0}"," · 更新 {0}"],
  "页码与信息字号": ["Page and info text size","ページ番号と情報の文字サイズ"],
  "阅读性能": ["Reader performance","リーダーの性能"],
  "普通阅读工具栏自动隐藏": ["Auto-hide reader controls","読書ツールバーを自動で隠す"],
  "阅读预加载页数": ["Preloaded pages","先読みページ数"],
  "0 表示关闭预加载": ["0 disables preloading","0 で先読みをオフ"],
  "界面配色与主题预览": ["Colors and themes","配色とテーマ"],
  "卡片、排序、记录与标签检索": ["Cards, sorting, history and tags","カード・並び順・履歴・タグ"],
  "进度显示": ["Progress display","進捗表示"],
  "卡片进度条与页数信息": ["Card progress and page numbers","カードの進捗とページ番号"],
  "新书首次打开时的阅读方式": ["Defaults for newly opened books","初めて開く作品の読書設定"],
  "阅读器": ["Reader","リーダー"],
  "页面排序、自动阅读、沉浸与缓存": ["Page order, auto reading and cache","ページ順・自動読書・キャッシュ"],
  "删除软件记录前的确认选项": ["Confirm before removing records","記録削除時の確認"],
  "信息页": ["Details","詳細"],
  "较小": ["Small","小"],
  "较大": ["Large","大"],
  "大号": ["Extra large","特大"],
  "自动": ["Automatic","自動"],
  "均衡": ["Balanced","バランス"],
  "高性能": ["High performance","高性能"],
  "自定义": ["Custom","カスタム"],
  "关闭打开提示": [
    "Dismiss opening notice",
    "開く際の通知を閉じる"
  ],
  "每本漫画的阅读设置": [
    "Reading settings for this book",
    "作品ごとの読書設定"
  ],
  "当前漫画": [
    "Current book",
    "現在の作品"
  ],
  "仅影响所选漫画的页面和自动阅读，不改变资源库排序。": [
    "Applies to page order and auto reading for this book. Library sorting stays the same.",
    "この作品のページ順と自動読書に適用されます。ライブラリの並び順は変わりません。"
  ],
  "正在读取阅读设置…": [
    "Loading reading settings…",
    "読書設定を読み込み中…"
  ],
  "打开漫画后，可在这里设置。": [
    "Open a book to change its reading settings here.",
    "作品を開くと、ここで読書設定を変更できます。"
  ],
  "PDF / EPUB 保持文档原有顺序。": [
    "PDF / EPUB keeps the document's original order.",
    "PDF / EPUB は文書の元の順序を保持します。"
  ],
  "页面排序": [
    "Page order",
    "ページの並び順"
  ],
  "此漫画未提供页面修改时间，仅支持文件名排序。": [
    "This book has no page modification dates. Sort by filename instead.",
    "ページの更新日時がないため、ファイル名でのみ並べ替えられます。"
  ],
  "时间缺失排在最后；时间相同按文件名自然升序。重排保留当前图片与书签。": [
    "Pages without dates come last. Ties use natural filename order. The current image and bookmarks are preserved.",
    "日時のないページは最後に、同じ日時はファイル名順に並びます。現在の画像としおりは保持されます。"
  ],
  "翻页间隔": [
    "Page interval",
    "ページ送り間隔"
  ],
  "翻页设置": ["Page turning", "ページ送り設定"],
  "全景翻页页数": ["Pages per panorama turn", "パノラマのページ送り量"],
  "自动翻页间隔": ["Auto-turn interval", "自動ページ送りの間隔"],
  "全景滚动速度": [
    "Continuous scroll speed",
    "連続スクロール速度"
  ],
  "滚动速度": [
    "Scroll speed",
    "スクロール速度"
  ],
  "秒": [
    "s",
    "秒"
  ],
  "像素/秒": [
    "px/s",
    "px/秒"
  ],
  "播放按钮启动 / 暂停。普通阅读按间隔翻页，全景连续阅读平滑滚动。": [
    "Use Play to start or pause. Pages turn at the set interval; continuous mode scrolls smoothly.",
    "再生ボタンで開始・一時停止します。通常は指定間隔でページを送り、連続表示では滑らかにスクロールします。"
  ],
  "正在保存…": [
    "Saving…",
    "保存中…"
  ],
  "列": [
    "columns",
    "列"
  ],
  "第 {0} 页：{1}": [
    "Page {0}: {1}",
    "{0} ページ：{1}"
  ],
  "预览不可用，{0}仍可尝试阅读": [
    "Preview unavailable. You can still try reading {0}.",
    "プレビューは表示できませんが、{0} は開ける場合があります。"
  ],
  "重命名本地文件": [
    "Rename local file",
    "ローカルファイル名を変更"
  ],
  "删除资源": [
    "Delete resource",
    "リソースを削除"
  ],
  "已选择 {0} 个资源": [
    "{0} resources selected",
    "{0} 件のリソースを選択中"
  ],
  "新名称": [
    "New name",
    "新しい名前"
  ],
  "新文件名": [
    "New filename",
    "新しいファイル名"
  ],
  "直接修改本地名称，保留扩展名。收藏、书签、书架和阅读进度会同步更新。": [
    "Renames the local file, keeping its extension. Favorites, bookmarks, shelves and reading progress are updated.",
    "拡張子を保ったまま名前を変更します。お気に入り、しおり、本棚、読書進捗も更新されます。"
  ],
  "仅移除索引": [
    "Remove from index only",
    "インデックスからのみ削除"
  ],
  "保留本地文件，移除 Omi 中的资源及关联记录。可在资源库恢复文件索引。": [
    "Keeps the local file and removes its Omi entry and linked records. You can restore the file index in the library.",
    "ローカルファイルを残し、Omi の項目と関連記録を削除します。ライブラリでインデックスを復元できます。"
  ],
  "删除本地文件": [
    "Delete local file",
    "ローカルファイルを削除"
  ],
  "同时删除本地文件（回收站）": [
    "Also delete local files (Recycle Bin)",
    "ローカルファイルも削除（ごみ箱）"
  ],
  "永久删除手机中的文件或整个文件夹及其内容，无法通过 Omi 恢复。": [
    "Permanently deletes the file or folder and its contents from your phone. Omi cannot restore it.",
    "端末上のファイル、またはフォルダーとその内容を完全に削除します。Omi では復元できません。"
  ],
  "文件或整个文件夹移入 Windows 回收站，同时移除关联记录。": [
    "Moves the file or folder to the Windows Recycle Bin and removes linked records.",
    "ファイルまたはフォルダーをごみ箱に移動し、関連記録を削除します。"
  ],
  "取消": [
    "Cancel",
    "キャンセル"
  ],
  "正在处理…": [
    "Processing…",
    "処理中…"
  ],
  "确认重命名": [
    "Rename",
    "名前を変更"
  ],
  "永久删除": [
    "Delete permanently",
    "完全に削除"
  ],
  "移入回收站": [
    "Move to Recycle Bin",
    "ごみ箱に移動"
  ],
  "移除索引": [
    "Remove index",
    "インデックスを削除"
  ],
  "资源操作": [
    "Resource actions",
    "リソースの操作"
  ],
  "整理资源": [
    "Organize resources",
    "リソースを整理"
  ],
  "新标签": [
    "New tag",
    "新しいタグ"
  ],
  "输入标签，逗号分隔": [
    "Enter tags, separated by commas",
    "タグをカンマ区切りで入力"
  ],
  "添加": [
    "Add",
    "追加"
  ],
  "资源标签": [
    "Resource tags",
    "リソースのタグ"
  ],
  "标签": [
    "Tags",
    "タグ"
  ],
  "移除标签：{0}": [
    "Remove tag: {0}",
    "タグを削除：{0}"
  ],
  "未设置标签": [
    "No tags",
    "タグなし"
  ],
  "添加标签": [
    "Add tags",
    "タグを追加"
  ],
  "资源简介区域": [
    "Description area",
    "説明欄"
  ],
  "简介": [
    "Description",
    "説明"
  ],
  "保存简介": [
    "Save description",
    "説明を保存"
  ],
  "编辑简介": [
    "Edit description",
    "説明を編集"
  ],
  "保存": [
    "Save",
    "保存"
  ],
  "编辑": [
    "Edit",
    "編集"
  ],
  "资源简介": [
    "Resource description",
    "リソースの説明"
  ],
  "暂无简介": [
    "No description",
    "説明なし"
  ],
  "搜索漫画、名称或标签": [
    "Search comics, names or tags",
    "作品名やタグを検索"
  ],
  "搜索名称、标签、备注": [
    "Search names, tags and notes",
    "名前・タグ・メモを検索"
  ],
  "关闭搜索": [
    "Close search",
    "検索を閉じる"
  ],
  "资源库目录": [
    "Library folders",
    "ライブラリのフォルダー"
  ],
  "搜索": [
    "Search",
    "検索"
  ],
  "切换列表卡片": [
    "Switch to list",
    "リスト表示に切り替え"
  ],
  "切换网格卡片": [
    "Switch to grid",
    "グリッド表示に切り替え"
  ],
  "显示选项": [
    "Display options",
    "表示オプション"
  ],
  "管理资源库 {0}": [
    "Manage library {0}",
    "ライブラリ {0} を管理"
  ],
  "资源库": [
    "Library",
    "ライブラリ"
  ],
  "添加漫画目录后即可开始阅读。": [
    "Add a comics folder to start reading.",
    "漫画のフォルダーを追加すると読み始められます。"
  ],
  "添加目录": [
    "Add folder",
    "フォルダーを追加"
  ],
  "打开文件": [
    "Open file",
    "ファイルを開く"
  ],
  "上一组预览": [
    "Previous previews",
    "前のプレビュー"
  ],
  "上一页资源": [
    "Previous resource page",
    "リソースの前のページ"
  ],
  "跳转页码，当前 {0} / {1}": [
    "Go to page, currently {0} / {1}",
    "ページへ移動、現在 {0} / {1}"
  ],
  "下一组预览": [
    "Next previews",
    "次のプレビュー"
  ],
  "下一页资源": [
    "Next resource page",
    "リソースの次のページ"
  ],
  "跳转页码": [
    "Go to page",
    "ページへ移動"
  ],
  "页码": [
    "Page number",
    "ページ番号"
  ],
  "跳转页码输入": [
    "Enter page number",
    "ページ番号を入力"
  ],
  "跳转": [
    "Go",
    "移動"
  ],
  "预览分页": [
    "Preview pages",
    "プレビューのページ"
  ],
  "浮动预览分页": [
    "Floating page navigation",
    "フローティングページナビゲーション"
  ],
  "拖动页面预览": [
    "Scrub page previews",
    "ページプレビューをドラッグ"
  ],
  "取消收藏": [
    "Remove favorite",
    "お気に入りから削除"
  ],
  "收藏": [
    "Favorites",
    "お気に入り"
  ],
  "文件不可用": [
    "File unavailable",
    "ファイルを利用できません"
  ],
  "选择 {0}": [
    "Select {0}",
    "{0} を選択"
  ],
  "打开资源信息": [
    "Open resource details",
    "リソース情報を開く"
  ],
  "设置": [
    "Settings",
    "設定"
  ],
  "返回设置": [
    "Back to settings",
    "設定に戻る"
  ],
  "关闭设置": [
    "Close settings",
    "設定を閉じる"
  ],
  "设置分类": [
    "Settings categories",
    "設定のカテゴリ"
  ],
  "界面主题": [
    "Theme",
    "テーマ"
  ],
  "调整栏目布局": [
    "Customize section layout",
    "一覧のレイアウトを調整"
  ],
  "主页": ["Home", "ホーム"],
  "启动页": ["Startup page", "起動時の画面"],
  "卡片布局": [
    "Card layout",
    "カードの表示形式"
  ],
  "网格列数": [
    "Grid columns",
    "グリッドの列数"
  ],
  "列表封面尺寸": [
    "List cover size",
    "リストの表紙サイズ"
  ],
  "缩略预览行宽": [
    "Preview width",
    "プレビューの幅"
  ],
  "搜索匹配方式": [
    "Search matching",
    "検索の一致方法"
  ],
  "每页资源数量": [
    "Items per page",
    "1 ページの表示件数"
  ],
  "资源库默认排序": [
    "Default library order",
    "ライブラリの既定の並び順"
  ],
  "文件夹优先": [
    "Folders first",
    "フォルダーを先に表示"
  ],
  "资源库隐藏已加入书架的资源": [
    "Hide shelved items in the library",
    "ルートで本棚に追加済みの項目を非表示"
  ],
  "最近阅读记录上限": [
    "Recent reading limit",
    "最近読んだ作品の記録上限"
  ],
  "打开漫画时的缩放": [
    "Zoom when opening a book",
    "作品を開くときの拡大率"
  ],
  "适应窗口": [
    "Fit screen",
    "画面に合わせる"
  ],
  "默认开启全景连环画模式": [
    "Continuous mode by default",
    "連続表示を既定にする"
  ],
  "默认阅读流向": [
    "Default reading flow",
    "既定の表示方向"
  ],
  "默认单双页": [
    "Default page layout",
    "既定のページ表示"
  ],
  "默认翻页方向": [
    "Default page direction",
    "既定のページ送り方向"
  ],
  "封面单独显示": [
    "Show cover separately",
    "表紙を単独表示"
  ],
  "智能识别跨页图": [
    "Detect spread images",
    "見開き画像を自動検出"
  ],
  "音量键翻页": [
    "Volume key page turns",
    "音量キーでページ送り"
  ],
  "反转音量键翻页方向": [
    "Reverse volume keys",
    "音量キーの方向を反転"
  ],
  "全景音量键翻页间隔": [
    "Volume key scroll distance",
    "連続表示の音量キースクロール量"
  ],
  "阅读页面磁盘缓存": [
    "Reading disk cache",
    "読書用ディスクキャッシュ"
  ],
  "封面与预览磁盘缓存": [
    "Cover and preview disk cache",
    "表紙・プレビューのディスクキャッシュ"
  ],
  "已用：阅读": [
    "Used: reading",
    "使用量：読書"
  ],
  "MB · 封面": [
    "MB · covers",
    "MB · 表紙"
  ],
  "正在清理…": [
    "Clearing…",
    "削除中…"
  ],
  "清理磁盘缓存": [
    "Clear disk cache",
    "ディスクキャッシュを削除"
  ],
  "阅读图片内存缓存": [
    "Reading image memory cache",
    "読書画像のメモリキャッシュ"
  ],
  "预加载范围": [
    "Preload range",
    "先読み範囲"
  ],
  "图片并发加载数": [
    "Concurrent image loads",
    "画像の同時読み込み数"
  ],
  "删除标签前确认": [
    "Confirm before deleting tags",
    "タグの削除前に確認"
  ],
  "版本": [
    "Version",
    "バージョン"
  ],
  "添加手机中的漫画目录，即可离线阅读图片、ZIP／RAR／7z 压缩包、PDF 和 EPUB。": [
    "Add a folder on your phone to read images, ZIP/RAR/7z archives, PDF and EPUB offline.",
    "端末の漫画フォルダーを追加すると、画像、ZIP／RAR／7z、PDF、EPUB をオフラインで読めます。"
  ],
  "用书架、收藏和标签整理漫画，阅读进度与书签自动保留。各栏目可单独选择网格或缩略图列表。": [
    "Organize comics with shelves, favorites and tags. Reading progress and bookmarks are saved. Each section has its own grid or thumbnail list layout.",
    "本棚、お気に入り、タグで作品を整理できます。読書進捗としおりは保存され、各画面でグリッドやサムネイルリストを個別に選べます。"
  ],
  "轻点画面中央显示阅读工具，滑动或轻点两侧翻页；支持音量键翻页、双指缩放、双页、全景和自动阅读。": [
    "Tap the center for reading tools. Swipe or tap either side to turn pages. Volume keys, pinch zoom, spreads, continuous scrolling and auto reading are supported.",
    "画面中央をタップすると読書ツールを表示します。スワイプや左右のタップでページ送りでき、音量キー、ピンチズーム、見開き、連続表示、自動読書にも対応しています。"
  ],
  "针对手机优化大图显示与相邻页预读。临时页面缓存退出后清理，清晰底图限额保留；配色、语言及缓存容量可在设置中调整。": [
    "Large images and nearby-page preloading are optimized for phones. Temporary pages are cleared on exit; clear base images stay within a fixed cache limit. Customize the theme, language and cache size in Settings.",
    "大きな画像の表示と隣接ページの先読みを端末向けに最適化しています。終了時に一時ページを削除し、鮮明な表示用画像は容量上限内で保持します。テーマ、言語、キャッシュ容量は設定で変更できます。"
  ],
  "关闭{0}": [
    "Close {0}",
    "{0}を閉じる"
  ],
  "完成": [
    "Done",
    "完了"
  ],
  "继续上次阅读": [
    "Resume reading",
    "前回の続きから読む"
  ],
  "OmiComic 品牌签名": [
    "OmiComic signature",
    "OmiComic シグネチャー"
  ],
  "阅读设置": [
    "Reading settings",
    "読書設定"
  ],
  "阅读进度": [
    "Reading progress",
    "読書進捗"
  ],
  "画面调整": [
    "Image adjustments",
    "画面調整"
  ],
  "暂停自动阅读": [
    "Pause auto reading",
    "自動読書を一時停止"
  ],
  "开始自动阅读": [
    "Start auto reading",
    "自動読書を開始"
  ],
  "关闭面板": [
    "Close panel",
    "パネルを閉じる"
  ],
  "启用画面调整": [
    "Enable image adjustments",
    "画面調整を有効にする"
  ],
  "全局画面调整": [
    "Global adjustments",
    "全体の画面調整"
  ],
  "{0} · 当前漫画单独保存": [
    "{0} · saved for this book",
    "{0} · この作品に保存"
  ],
  "基础调整": [
    "Basic adjustments",
    "基本調整"
  ],
  "亮度": [
    "Brightness",
    "明るさ"
  ],
  "对比度": [
    "Contrast",
    "コントラスト"
  ],
  "伽马": [
    "Gamma",
    "ガンマ"
  ],
  "滤镜": [
    "Filters",
    "フィルター"
  ],
  "暖色": [
    "Warmth",
    "暖色"
  ],
  "灰度": [
    "Grayscale",
    "グレースケール"
  ],
  "反色": [
    "Invert colors",
    "色を反転"
  ],
  "图像处理": [
    "Image processing",
    "画像処理"
  ],
  "锐化": [
    "Sharpening",
    "シャープネス"
  ],
  "降噪": [
    "Noise reduction",
    "ノイズ除去"
  ],
  "EPUB 支持基础调整与滤镜。": [
    "EPUB supports basic adjustments and filters.",
    "EPUB は基本調整とフィルターに対応しています。"
  ],
  "保守保护文字、网点与细线，恢复默认即可显示原图。": [
    "Preserves text, halftones and fine lines. Reset to view the original.",
    "文字、網点、細線を保護します。既定値に戻すと元の画像を表示します。"
  ],
  "恢复默认": [
    "Reset to defaults",
    "既定値に戻す"
  ],
  "重命名书签": [
    "Rename bookmark",
    "しおりの名前を変更"
  ],
  "书签名称": [
    "Bookmark name",
    "しおりの名前"
  ],
  "打开资源库": [
    "Open library",
    "ライブラリを開く"
  ],
  "我的资源库": [
    "My library",
    "マイライブラリ"
  ],
  "最近阅读与阅读状态": [
    "Recent books and progress",
    "最近読んだ作品と進捗"
  ],
  "最近阅读": [
    "Recent",
    "最近読んだ作品"
  ],
  "正在整理你的阅读记录…": [
    "Loading your reading history…",
    "読書履歴を読み込み中…"
  ],
  "继续阅读 {0}{1}": [
    "Continue reading {0}{1}",
    "{0}{1} の続きを読む"
  ],
  "正在打开…": [
    "Opening…",
    "開いています…"
  ],
  "继续阅读": [
    "Continue reading",
    "続きを読む"
  ],
  "打开阅读": [
    "Read",
    "読む"
  ],
  "阅读记录暂未就绪": [
    "Reading history unavailable",
    "読書履歴を読み込めません"
  ],
  "你的故事，即将开始": [
    "Your next story starts here",
    "次の物語を、ここから"
  ],
  "可以重试，或前往资源库打开漫画。": [
    "Try again, or open a book from the library.",
    "再試行するか、ライブラリから作品を開いてください。"
  ],
  "把喜欢的漫画加入资源库，下一次从这里接着看。": [
    "Add comics to your library and pick up here next time.",
    "漫画をライブラリに追加すると、次回はここから続きを読むことができます。"
  ],
  "重新加载": [
    "Reload",
    "再読み込み"
  ],
  "关闭错误提示": [
    "Dismiss error",
    "エラーを閉じる"
  ],
  "灰蓝色漫画少女插画": [
    "Blue-gray manga illustration",
    "青灰色の漫画イラスト"
  ],
  "正在阅读的少女插画": [
    "Illustration of a girl reading",
    "本を読む少女のイラスト"
  ],
  "首页导航": [
    "Home navigation",
    "ホームのナビゲーション"
  ],
  "进入资源库": [
    "Library",
    "ライブラリ"
  ],
  "刷新": [
    "Refresh",
    "更新"
  ],
  "只属于你的阅读时光": [
    "Your own reading time",
    "あなただけの読書時間"
  ],
  "显示其余 {0} 个标签": [
    "Show {0} more tags",
    "残り {0} 個のタグを表示"
  ],
  "另有 {0} 个标签": [
    "{0} more tags",
    "ほか {0} 個のタグ"
  ],
  "路径失效": [
    "Path unavailable",
    "パスが無効です"
  ],
  "资源信息": [
    "Resource details",
    "リソース情報"
  ],
  "{0}选择操作": [
    "{0} selection actions",
    "{0}の選択操作"
  ],
  "选择": [
    "Select",
    "選択"
  ],
  "已选择": [
    "Selected",
    "選択中"
  ],
  "项": [
    "items",
    "件"
  ],
  "全选": [
    "Select all",
    "すべて選択"
  ],
  "取消全选": [
    "Deselect all",
    "すべての選択を解除"
  ],
  "退出选择": [
    "Exit selection",
    "選択を終了"
  ],
  "标签管理": [
    "Manage tags",
    "タグ管理"
  ],
  "删除": [
    "Delete",
    "削除"
  ],
  "暂无标签": [
    "No tags yet",
    "タグはありません"
  ],
  "标签筛选": [
    "Filter by tags",
    "タグで絞り込み"
  ],
  "模糊模式下，多个标签命中任一项即生效。": [
    "Fuzzy mode matches any selected tag.",
    "あいまい検索では、いずれかのタグに一致すれば表示します。"
  ],
  "精准模式下，多个标签按完整标签名同时生效。": [
    "Exact mode requires every full tag name to match.",
    "完全一致では、すべてのタグ名が一致する必要があります。"
  ],
  "搜索标签": [
    "Search tags",
    "タグを検索"
  ],
  "输入标签名或拼音片段": [
    "Enter a tag name or pinyin",
    "タグ名またはピンインを入力"
  ],
  "输入完整标签名": [
    "Enter the full tag name",
    "完全なタグ名を入力"
  ],
  "清空标签搜索": [
    "Clear tag search",
    "タグ検索をクリア"
  ],
  "标签建议": [
    "Tag suggestions",
    "タグの候補"
  ],
  "搜索模式": [
    "Search mode",
    "検索モード"
  ],
  "标签侧边栏搜索模式": [
    "Tag sidebar search mode",
    "タグサイドバーの検索モード"
  ],
  "模糊": [
    "Fuzzy",
    "あいまい"
  ],
  "精准": [
    "Exact",
    "完全一致"
  ],
  "当前筛选": [
    "Current filters",
    "現在の絞り込み"
  ],
  "全部标签": [
    "All tags",
    "すべてのタグ"
  ],
  "清除选择": [
    "Clear selection",
    "選択を解除"
  ],
  "选择模式只用于删除标签本身，不改变当前筛选。": [
    "Selection mode deletes tags without changing the current filter.",
    "選択モードはタグの削除用です。現在の絞り込み条件は変わりません。"
  ],
  "删除选择模式中，点击下方标签选择待删除项，按 Esc 退出，按 Del 删除。": [
    "Select tags below to delete. Esc exits; Delete removes them.",
    "下のタグを選択して削除します。Esc で終了、Del で削除します。"
  ],
  "点击选择或取消待删除标签": [
    "Select or deselect tags to delete",
    "削除するタグを選択・解除"
  ],
  "拖拽调整标签顺序": [
    "Drag to reorder tags",
    "ドラッグしてタグを並べ替え"
  ],
  "重命名分类 {0}": [
    "Rename category {0}",
    "分類 {0} の名前を変更"
  ],
  "返回资源列表": [
    "Back to resources",
    "リソース一覧に戻る"
  ],
  "详情操作": [
    "Detail actions",
    "詳細の操作"
  ],
  "第 {0} / {1} {2} · {3}%": [
    "{0} / {1} {2} · {3}%",
    "{0} / {1} {2} · {3}%"
  ],
  "打开后继续阅读": [
    "Open to continue reading",
    "開いて続きを読む"
  ],
  "正在读取页面清单": [
    "Loading page list",
    "ページ一覧を読み込み中"
  ],
  "展开详情": [
    "Expand details",
    "詳細を展開"
  ],
  "书签资源": [
    "Bookmarked resource",
    "しおりのリソース"
  ],
  "· 共 {0} {1}": [
    "· {0} {1} total",
    "· 全 {0} {1}"
  ],
  "第 {0} {1} / 共 {2} {3}": [
    "{0} {1} / {2} {3}",
    "{0} {1} / 全 {2} {3}"
  ],
  "等待页面清单": [
    "Waiting for page list",
    "ページ一覧を待機中"
  ],
  "缩略预览": [
    "Thumbnails",
    "サムネイル"
  ],
  "共 {0} {1} · 使用上方按钮继续阅读": [
    "{0} {1} · use the button above to resume",
    "全 {0} {1} · 上のボタンから続きを読む"
  ],
  "使用上方按钮开始阅读": [
    "Use the button above to start reading",
    "上のボタンから読み始める"
  ],
  "共 {0} 页 · {1}": [
    "{0} pages · {1}",
    "全 {0} ページ · {1}"
  ],
  "路径": [
    "Path",
    "パス"
  ],
  "资源路径": [
    "Resource path",
    "リソースのパス"
  ],
  "复制路径": [
    "Copy path",
    "パスをコピー"
  ],
  "已选择第": [
    "Selected page",
    "選択中のページ"
  ],
  "页": [
    "pages",
    "ページ"
  ],
  "缩略预览大小": [
    "Thumbnail size",
    "サムネイルサイズ"
  ],
  "页面缩略图": [
    "Page thumbnails",
    "ページのサムネイル"
  ],
  "无法读取页面预览": [
    "Cannot load page previews",
    "ページのプレビューを読み込めません"
  ],
  "请返回后重新打开资源信息。": [
    "Go back and reopen resource details.",
    "戻ってからリソース情報を開き直してください。"
  ],
  "文档": [
    "document",
    "文書"
  ],
  "使用上方阅读按钮打开，沿用当前阅读模式。": [
    "Open with the Read button above using the current reading mode.",
    "上の読書ボタンから、現在の読書モードで開きます。"
  ],
  "漫画详情": [
    "Comic details",
    "作品の詳細"
  ],
  "我的书架": [
    "My shelves",
    "マイ本棚"
  ],
  "漫画操作": [
    "Comic actions",
    "作品の操作"
  ],
  "重命名": [
    "Rename",
    "名前を変更"
  ],
  "删除资源库": [
    "Remove library",
    "ライブラリを削除"
  ],
  "书架分类": [
    "Shelf categories",
    "本棚の分類"
  ],
  "管理分类 {0}": [
    "Manage category {0}",
    "分類 {0} を管理"
  ],
  "新建分类": [
    "New category",
    "分類を作成"
  ],
  "新建书架": [
    "New shelf",
    "本棚を作成"
  ],
  "重命名分类": [
    "Rename category",
    "分類の名前を変更"
  ],
  "删除分类": [
    "Delete category",
    "分類を削除"
  ],
  "仅调整": [
    "Only customize",
    "設定対象："
  ],
  "的显示方式。": [
    "display settings.",
    "の表示形式。"
  ],
  "刷新资源库": [
    "Refresh library",
    "ライブラリを更新"
  ],
  "恢复文件索引 (": [
    "Restore file index (",
    "ファイルのインデックスを復元（"
  ],
  "应用设置": [
    "App settings",
    "アプリ設定"
  ],
  "主导航": [
    "Main navigation",
    "メインナビゲーション"
  ],
  "书架": [
    "Shelves",
    "本棚"
  ],
  "书签": [
    "Bookmarks",
    "しおり"
  ],
  "临时存放": [
    "Temporary",
    "一時保管"
  ],
  "搜索{0}": [
    "Search {0}",
    "{0}を検索"
  ],
  "搜索收藏": [
    "Search favorites",
    "お気に入りを検索"
  ],
  "搜索书签": [
    "Search bookmarks",
    "しおりを検索"
  ],
  "搜索书架": [
    "Search shelves",
    "本棚を検索"
  ],
  "搜索当前书架": [
    "Search this shelf",
    "この本棚を検索"
  ],
  "搜索当前目录": [
    "Search this folder",
    "このフォルダーを検索"
  ],
  "搜索{0}名称、备注或标签": [
    "Search {0} names, notes or tags",
    "{0}の名前・メモ・タグを検索"
  ],
  "搜索收藏文件名、备注或标签": [
    "Search favorite filenames, notes or tags",
    "お気に入りのファイル名・メモ・タグを検索"
  ],
  "搜索书签资源、页面、备注或标签": [
    "Search bookmark resources, pages, notes or tags",
    "しおりのリソース・ページ・メモ・タグを検索"
  ],
  "搜索书架、内部资源、备注或标签": [
    "Search shelves, resources, notes or tags",
    "本棚・リソース・メモ・タグを検索"
  ],
  "搜索当前书架内资源、备注或标签": [
    "Search resources, notes or tags in this shelf",
    "この本棚のリソース・メモ・タグを検索"
  ],
  "搜索当前目录、备注或标签": [
    "Search this folder, notes or tags",
    "このフォルダー・メモ・タグを検索"
  ],
  "清空搜索": [
    "Clear search",
    "検索をクリア"
  ],
  "按标签筛选": [
    "Filter by tag",
    "タグで絞り込み"
  ],
  "排序方式": [
    "Sort order",
    "並び順"
  ],
  "调整缩略图和进度显示": [
    "Adjust thumbnails and progress display",
    "サムネイルと進捗表示を調整"
  ],
  "视图": [
    "View",
    "表示"
  ],
  "视图设置": [
    "View settings",
    "表示設定"
  ],
  "调整卡片和阅读进度显示": [
    "Adjust cards and reading progress",
    "カードと読書進捗の表示を調整"
  ],
  "调整当前页面的卡片大小": [
    "Adjust card size for this page",
    "この画面のカードサイズを調整"
  ],
  "卡片大小": [
    "Card size",
    "カードサイズ"
  ],
  "缩略图大小": [
    "Thumbnail size",
    "サムネイルサイズ"
  ],
  "进度条": [
    "Progress bar",
    "進捗バー"
  ],
  "进度文本": [
    "Progress text",
    "進捗テキスト"
  ],
  "文本方式": [
    "Text format",
    "テキスト形式"
  ],
  "进度文本方式": [
    "Progress text format",
    "進捗テキストの形式"
  ],
  "进度条粗细": [
    "Progress bar thickness",
    "進捗バーの太さ"
  ],
  "刷新并检测失效资源": [
    "Refresh and check unavailable resources",
    "更新して無効なリソースを確認"
  ],
  "删除…": [
    "Delete…",
    "削除…"
  ],
  "返回": [
    "Back",
    "戻る"
  ],
  "正在打开": [
    "Opening",
    "開いています"
  ],
  "关闭提示": [
    "Dismiss notice",
    "通知を閉じる"
  ],
  "暂无{0}{1}": [
    "No {0}{1} yet",
    "{0}{1}はありません"
  ],
  "没有匹配的{0}": [
    "No matching {0}",
    "一致する{0}がありません"
  ],
  "直接打开、尚未加入资源库的文件会留在这里。右键可将所在目录加入资源库。": [
    "Files opened outside the library stay here. Right-click to add their folder to the library.",
    "ライブラリ外から開いたファイルがここに表示されます。右クリックでフォルダーをライブラリに追加できます。"
  ],
  "阅读文件夹图片或漫画压缩包后，这里会显示最近资源卡片。": [
    "Recently opened comics appear here.",
    "最近開いた作品がここに表示されます。"
  ],
  "请尝试缩短关键词、清空搜索内容或取消标签筛选。": [
    "Try a shorter query, clear the search or remove tag filters.",
    "キーワードを短くするか、検索やタグの絞り込みを解除してください。"
  ],
  "{0}资源列表": [
    "{0} resource list",
    "{0}のリソース一覧"
  ],
  "{0}继续阅读：{1}": [
    "{0}Continue reading: {1}",
    "{0}続きを読む：{1}"
  ],
  "展开全部分类": [
    "Expand all categories",
    "すべての分類を展開"
  ],
  "分类": [
    "Categories",
    "分類"
  ],
  "书架分类轨道": [
    "Shelf category strip",
    "本棚分類バー"
  ],
  "新建书架分类": [
    "New shelf category",
    "本棚の分類を作成"
  ],
  "＋ 新建分类": [
    "＋ New category",
    "＋ 分類を作成"
  ],
  "全部书架分类": [
    "All shelf categories",
    "すべての本棚分類"
  ],
  "暂无书架": [
    "No shelves yet",
    "本棚はありません"
  ],
  "没有匹配的书架": [
    "No matching shelves",
    "一致する本棚がありません"
  ],
  "点击新建书架后，它会显示在当前书架栏中。": [
    "Create a shelf to add it to this category.",
    "本棚を作成すると、現在の分類に表示されます。"
  ],
  "请尝试清空搜索内容。": [
    "Try clearing the search.",
    "検索をクリアしてください。"
  ],
  "书架列表": [
    "Shelf list",
    "本棚一覧"
  ],
  "个资源": [
    "resources",
    "件のリソース"
  ],
  "· 更新于 {0}": [
    "· updated {0}",
    "· 更新 {0}"
  ],
  "暂无收藏": [
    "No favorites yet",
    "お気に入りはありません"
  ],
  "没有匹配的收藏": [
    "No matching favorites",
    "一致するお気に入りがありません"
  ],
  "在资源卡片右下角点击爱心后，收藏资源会显示在这里。": [
    "Tap the heart on a resource card to add it here.",
    "リソースカードのハートをタップすると、ここに追加されます。"
  ],
  "请尝试清空搜索内容或选择全部标签。": [
    "Clear the search or select all tags.",
    "検索をクリアするか、すべてのタグを選択してください。"
  ],
  "收藏资源列表": [
    "Favorite resources",
    "お気に入りのリソース"
  ],
  "· 收藏": [
    "· favorite",
    "· お気に入り"
  ],
  "暂无书签": [
    "No bookmarks yet",
    "しおりはありません"
  ],
  "没有匹配的书签": [
    "No matching bookmarks",
    "一致するしおりがありません"
  ],
  "在阅读器中点击页码旁的书签按钮后，当前页会显示在这里。": [
    "Tap the bookmark button beside the page number to save the current page here.",
    "読書画面のページ番号横のしおりボタンで、現在のページを保存できます。"
  ],
  "书签卡片列表": [
    "Bookmark list",
    "しおり一覧"
  ],
  "页面名称未知": [
    "Unknown page name",
    "ページ名が不明です"
  ],
  "请选择书架": [
    "Select a shelf",
    "本棚を選択してください"
  ],
  "返回书架栏后，": [
    "Go back to the shelf list, then",
    "本棚一覧に戻り、"
  ],
  "点击": [
    "tap",
    "タップ"
  ],
  "双击": [
    "double-click",
    "ダブルクリック"
  ],
  "书架卡片进入内部资源视图。": [
    "a shelf card to view its contents.",
    "して本棚の内容を表示します。"
  ],
  "返回书架": [
    "Back to shelves",
    "本棚に戻る"
  ],
  "此书架为空": [
    "This shelf is empty",
    "この本棚は空です"
  ],
  "没有匹配的资源": [
    "No matching resources",
    "一致するリソースがありません"
  ],
  "在资源卡片右键菜单中选择加入书架。": [
    "Choose Add to shelf from a resource's actions.",
    "リソースの操作メニューで「本棚に追加」を選んでください。"
  ],
  "书架资源列表": [
    "Shelf resources",
    "本棚のリソース"
  ],
  "· 书架": [
    "· shelf",
    "· 本棚"
  ],
  "正在读取目录": [
    "Loading folder",
    "フォルダーを読み込み中"
  ],
  "请稍候。": [
    "Please wait.",
    "お待ちください。"
  ],
  "从本地目录开始浏览": [
    "Browse a local folder",
    "ローカルフォルダーから始める"
  ],
  "选择漫画目录，直接阅读图片、ZIP / CBZ、RAR / CBR、7z / CB7、PDF 和 EPUB。": [
    "Choose a comics folder to read images, ZIP/CBZ, RAR/CBR, 7z/CB7, PDF and EPUB.",
    "漫画フォルダーを選ぶと、画像、ZIP/CBZ、RAR/CBR、7z/CB7、PDF、EPUB を読めます。"
  ],
  "添加漫画目录后，这里会显示文件夹、图片、ZIP / CBZ、RAR / CBR、7z / CB7、PDF 和 EPUB。": [
    "Choose a root folder to list folders, images, archives, PDF, EPUB and other files.",
    "ライブラリフォルダーを選ぶと、フォルダー、画像、圧縮ファイル、PDF、EPUB、その他のファイルを表示します。"
  ],
  "添加漫画目录": [
    "Add comics folder",
    "漫画フォルダーを追加"
  ],
  "空": [
    "Empty",
    "空"
  ],
  "此文件夹为空": [
    "This folder is empty",
    "このフォルダーは空です"
  ],
  "可以返回上一级或切换资源库目录。": [
    "Go up one level or choose another root folder.",
    "上の階層に戻るか、別のライブラリフォルダーを選択してください。"
  ],
  "没有匹配项目": [
    "No matching items",
    "一致する項目がありません"
  ],
  "请尝试缩短关键词或清空搜索内容。": [
    "Try a shorter query or clear the search.",
    "キーワードを短くするか、検索をクリアしてください。"
  ],
  "当前目录文件列表": [
    "Files in this folder",
    "現在のフォルダーのファイル一覧"
  ],
  "{0}打开文件夹：{1}": [
    "{0}Open folder: {1}",
    "{0}フォルダーを開く：{1}"
  ],
  "{0}阅读：{1}": [
    "{0}Read: {1}",
    "{0}読む：{1}"
  ],
  "{0}阅读压缩包：{1}": [
    "{0}Read archive: {1}",
    "{0}圧縮ファイルを読む：{1}"
  ],
  "{0}阅读 PDF：{1}": [
    "{0}Read PDF: {1}",
    "{0}PDF を読む：{1}"
  ],
  "{0}阅读 EPUB：{1}": [
    "{0}Read EPUB: {1}",
    "{0}EPUB を読む：{1}"
  ],
  "· 含 {0} 项目": [
    "· {0} items",
    "· {0} 件"
  ],
  "切换资源目录": [
    "Switch folder",
    "フォルダーを切り替え"
  ],
  "尚未添加目录": [
    "No folders added",
    "フォルダーが未追加です"
  ],
  "选择资源目录": [
    "Select a library folder",
    "ライブラリのフォルダーを選択"
  ],
  "资源目录列表": [
    "Library folder list",
    "ライブラリのフォルダー一覧"
  ],
  "右键删除引用 · 中键拖动排序": [
    "Right-click to remove · middle-drag to reorder",
    "右クリックで参照を削除 · 中ボタンでドラッグして並べ替え"
  ],
  "目录导航": [
    "Folder navigation",
    "フォルダーナビゲーション"
  ],
  "上一级": [
    "Parent folder",
    "上の階層"
  ],
  "前进": [
    "Forward",
    "進む"
  ],
  "分页": [
    "Pagination",
    "ページ移動"
  ],
  "顶部": [
    "Top",
    "先頭"
  ],
  "首页": [
    "Home",
    "ホーム"
  ],
  "上一页": [
    "Previous page",
    "前のページ"
  ],
  "第": [
    "Page",
    "第"
  ],
  "当前页码": [
    "Current page number",
    "現在のページ番号"
  ],
  "页 / 共": [
    "/ of",
    "ページ / 全"
  ],
  "下一页": [
    "Next page",
    "次のページ"
  ],
  "尾页": [
    "Last page",
    "最後のページ"
  ],
  "每页": [
    "Per page",
    "1 ページ"
  ],
  "每页数量": [
    "Items per page",
    "1 ページの件数"
  ],
  "按完整行向上取整，每页不拆行": [
    "Rounded up to complete rows",
    "行を分割せず、完全な行数に切り上げます"
  ],
  "实际": [
    "Actual",
    "実際"
  ],
  "主题配色": [
    "Theme colors",
    "テーマの配色"
  ],
  "选择后立即应用并自动保存，首页、资源库和阅读界面同步切换。": [
    "Applies and saves immediately across Home, Library and Reader.",
    "選択すると保存され、ホーム・ライブラリ・読書画面にすぐ反映されます。"
  ],
  "资源库设置": [
    "Library settings",
    "ライブラリ設定"
  ],
  "卡片尺寸": [
    "Card size",
    "カードサイズ"
  ],
  "资源库连续滚动，页码用于定位。每页数量按完整行向上取整，例如 7 列、每页 60 时实际为 63 项。": [
    "The library scrolls continuously. Page numbers locate items. Counts round up to whole rows: 60 items in 7 columns becomes 63.",
    "ライブラリは連続スクロールで、ページ番号は位置の移動に使います。件数は行単位に切り上げられ、7 列で 60 件なら 63 件になります。"
  ],
  "默认排序": [
    "Default sort order",
    "既定の並び順"
  ],
  "信息与标签面板透明度": [
    "Details and tags panel opacity",
    "情報・タグパネルの不透明度"
  ],
  "书架备注悬停延迟": [
    "Shelf note hover delay",
    "本棚メモのホバー待ち時間"
  ],
  "标签搜索模式": [
    "Tag search mode",
    "タグ検索モード"
  ],
  "进度显示设置": [
    "Progress display settings",
    "進捗表示の設定"
  ],
  "显示进度条": [
    "Show progress bar",
    "進捗バーを表示"
  ],
  "显示进度文本": [
    "Show progress text",
    "進捗テキストを表示"
  ],
  "进度文本模式": [
    "Progress text mode",
    "進捗テキストの形式"
  ],
  "安全与确认": [
    "Safety and confirmations",
    "安全と確認"
  ],
  "这些开关只控制删除软件记录前是否确认，不会删除磁盘中的真实文件。": [
    "These switches control confirmation before deleting app records. They do not delete files.",
    "アプリ内の記録を削除する前の確認を設定します。実際のファイルは削除しません。"
  ],
  "收藏批量删除前确认": [
    "Confirm bulk favorite removal",
    "お気に入りの一括削除前に確認"
  ],
  "书签批量删除前确认": [
    "Confirm bulk bookmark deletion",
    "しおりの一括削除前に確認"
  ],
  "最近阅读批量删除前确认": [
    "Confirm bulk history deletion",
    "履歴の一括削除前に確認"
  ],
  "默认阅读界面": [
    "Default reader",
    "既定の読書画面"
  ],
  "仅用于首次打开、尚无书籍专属阅读状态的新书；已阅读书籍会继续使用上次的设置。全景上下阅读时会临时切换为单页，退出后恢复原单双页设置。": [
    "Applies to books opened for the first time. Existing books keep their settings. Vertical continuous mode temporarily uses single pages and restores your layout on exit.",
    "初めて開く作品に適用します。読書済みの作品は前回の設定を使います。縦の連続表示中は一時的に単ページになり、終了すると元に戻ります。"
  ],
  "默认进入沉浸模式": [
    "Immersive mode by default",
    "没入モードを既定にする"
  ],
  "默认缩放模式": [
    "Default zoom mode",
    "既定の拡大表示"
  ],
  "阅读器设置": [
    "Reader settings",
    "リーダー設定"
  ],
  "阅读时，音量＋上一页、音量－下一页。退出阅读后恢复调节音量。": [
    "While reading, Volume Up goes back and Volume Down advances. Outside the reader they control volume.",
    "読書中は音量＋で前のページ、音量－で次のページに進みます。終了後は音量調整に戻ります。"
  ],
  "智能识别跨页图：": [
    "Detect spreads:",
    "見開きの自動検出："
  ],
  "开": [
    "On",
    "オン"
  ],
  "关": [
    "Off",
    "オフ"
  ],
  "鼠标滚轮翻页": [
    "Turn pages with mouse wheel",
    "マウスホイールでページ送り"
  ],
  "阅读器隐藏底部按钮": [
    "Hide bottom reader buttons",
    "読書画面の下部ボタンを隠す"
  ],
  "沉浸模式隐藏进度条": [
    "Hide progress in immersive mode",
    "没入モードで進捗を隠す"
  ],
  "自动隐藏延迟": [
    "Auto-hide delay",
    "自動非表示の待ち時間"
  ],
  "沉浸模式自动隐藏延迟": [
    "Immersive auto-hide delay",
    "没入モードの自動非表示待ち時間"
  ],
  "图片缓存预算（估算 MB）": [
    "Image cache budget (estimated MB)",
    "画像キャッシュ容量（推定 MB）"
  ],
  "0 表示仅保留当前可见页；该数值为图片数据与解码位图的估算预算": [
    "0 keeps only visible pages. This is an estimated budget for image data and decoded bitmaps.",
    "0 は表示中のページのみ保持します。画像データとデコード済み画像の推定容量です。"
  ],
  "前后各预加载页数": [
    "Pages to preload on each side",
    "前後それぞれの先読みページ数"
  ],
  "0 表示关闭推测预加载；其余数值分别应用于当前页前后两侧": [
    "0 disables speculative preloading. Other values apply to both sides of the current page.",
    "0 は先読みを無効にします。それ以外の値は現在のページの前後に適用されます。"
  ],
  "限制阅读器同时进行的图片读取请求数量": [
    "Limits simultaneous image requests.",
    "画像の同時読み込み数を制限します。"
  ],
  "切换按钮背景透明度": [
    "Navigation button background opacity",
    "切り替えボタン背景の不透明度"
  ],
  "隐藏标签列表": [
    "Hide tag list",
    "タグ一覧を隠す"
  ],
  "移除此资源库目录": [
    "Remove this root folder",
    "このライブラリフォルダーを削除"
  ],
  "选择文件": [
    "Select file",
    "ファイルを選択"
  ],
  "加入收藏": [
    "Add to favorites",
    "お気に入りに追加"
  ],
  "删除资源…": [
    "Delete resource…",
    "リソースを削除…"
  ],
  "查看资源信息": [
    "View resource details",
    "リソース情報を見る"
  ],
  "加入书架": [
    "Add to shelf",
    "本棚に追加"
  ],
  "复制原路径": [
    "Copy original path",
    "元のパスをコピー"
  ],
  "删除临时引用": [
    "Remove temporary reference",
    "一時参照を削除"
  ],
  "删除选中的 {0} 条最近记录": [
    "Delete {0} selected recent records",
    "選択した {0} 件の履歴を削除"
  ],
  "删除此最近记录": [
    "Delete this recent record",
    "この履歴を削除"
  ],
  "将所在目录加入资源库": [
    "Add containing folder to library",
    "保存先フォルダーをライブラリに追加"
  ],
  "置顶": [
    "Move to top",
    "先頭へ"
  ],
  "置底": [
    "Move to bottom",
    "末尾へ"
  ],
  "移除选中的 {0} 条收藏": [
    "Remove {0} selected favorites",
    "選択した {0} 件のお気に入りを削除"
  ],
  "移除收藏": [
    "Remove favorite",
    "お気に入りから削除"
  ],
  "重命名书架栏": [
    "Rename shelf category",
    "本棚分類の名前を変更"
  ],
  "删除选中的 {0} 个书架栏": [
    "Delete {0} selected shelf categories",
    "選択した {0} 件の本棚分類を削除"
  ],
  "删除书架栏": [
    "Delete shelf category",
    "本棚分類を削除"
  ],
  "新增书架栏": [
    "Add shelf category",
    "本棚分類を追加"
  ],
  "编辑备注": [
    "Edit note",
    "メモを編集"
  ],
  "清除设定封面": [
    "Reset cover",
    "表紙をリセット"
  ],
  "清空书架": [
    "Empty shelf",
    "本棚を空にする"
  ],
  "清空无效资源": [
    "Remove unavailable resources",
    "無効なリソースを削除"
  ],
  "设为封面": [
    "Set as cover",
    "表紙に設定"
  ],
  "移动到书架": [
    "Move to shelf",
    "本棚へ移動"
  ],
  "复制到书架": [
    "Copy to shelf",
    "本棚へコピー"
  ],
  "从当前书架移除": [
    "Remove from this shelf",
    "この本棚から削除"
  ],
  "删除选中的 {0} 条书签": [
    "Delete {0} selected bookmarks",
    "選択した {0} 件のしおりを削除"
  ],
  "删除此书签": [
    "Delete this bookmark",
    "このしおりを削除"
  ],
  "删除此标签": [
    "Delete this tag",
    "このタグを削除"
  ],
  "书架栏": [
    "Shelf category",
    "本棚分類"
  ],
  "输入书架名称": [
    "Enter shelf name",
    "本棚名を入力"
  ],
  "暂无其他书架。": [
    "No other shelves.",
    "ほかの本棚はありません。"
  ],
  "没有匹配的书架栏。": [
    "No matching shelf categories.",
    "一致する本棚分類がありません。"
  ],
  "暂无其他书架可复制。": [
    "No other shelves to copy to.",
    "コピー先の本棚がありません。"
  ],
  "暂无其他书架可移动。": [
    "No other shelves to move to.",
    "移動先の本棚がありません。"
  ],
  "没有匹配的书架。": [
    "No matching shelves.",
    "一致する本棚がありません。"
  ],
  "当前书架栏暂无可用书架。": [
    "No shelves available in this category.",
    "この分類に利用できる本棚はありません。"
  ],
  "新建书架栏": [
    "New shelf category",
    "本棚分類を作成"
  ],
  "名称": [
    "Name",
    "名前"
  ],
  "书架栏用于分组管理 OmiComic 内部的书架，不会创建真实文件夹，也不会移动、复制或修改漫画文件。": [
    "Categories organize shelves inside OmiComic. They do not create folders or move, copy or modify comic files.",
    "分類は OmiComic 内の本棚を整理するものです。実際のフォルダーの作成や、漫画ファイルの移動・コピー・変更は行いません。"
  ],
  "至少需要保留一个书架栏，当前选择不能全部删除。": [
    "At least one shelf category must remain.",
    "本棚分類は少なくとも 1 つ残す必要があります。"
  ],
  "只删除 OmiComic 内部的书架栏记录和其中的书架引用，不会删除任何原始漫画文件。": [
    "Removes only this category and its shelf references in OmiComic. Original comic files are kept.",
    "OmiComic 内の分類と本棚の参照のみ削除します。元の漫画ファイルは残ります。"
  ],
  "已选择 {0} 个书架栏": [
    "{0} shelf categories selected",
    "{0} 件の本棚分類を選択中"
  ],
  "当前书架栏暂无可加入的书架。": [
    "No shelves available to add to in this category.",
    "この分類に追加先の本棚がありません。"
  ],
  "已加入": [
    "Added",
    "追加済み"
  ],
  "部分已加入 · {0}": [
    "Partly added · {0}",
    "一部追加済み · {0}"
  ],
  "{0} 项": [
    "{0} items",
    "{0} 件"
  ],
  "新建书架并加入": [
    "Create shelf and add",
    "本棚を作成して追加"
  ],
  "暂无书架，请先新建。": [
    "Create a shelf first.",
    "先に本棚を作成してください。"
  ],
  "重命名书架": [
    "Rename shelf",
    "本棚の名前を変更"
  ],
  "编辑书架备注": [
    "Edit shelf note",
    "本棚のメモを編集"
  ],
  "备注": [
    "Note",
    "メモ"
  ],
  "书架只保存 OmiComic 内部引用，不会创建真实文件夹，也不会移动、复制或修改漫画文件。": [
    "Shelves store references inside OmiComic. They do not create folders or move, copy or modify comic files.",
    "本棚には OmiComic 内の参照だけを保存します。フォルダーの作成や漫画ファイルの移動・コピー・変更は行いません。"
  ],
  "删除书架": [
    "Delete shelf",
    "本棚を削除"
  ],
  "只删除 OmiComic 内部的书架记录和其中的资源引用，不会删除任何原始漫画文件。": [
    "Removes only the shelf and its references in OmiComic. Original comic files are kept.",
    "OmiComic 内の本棚と参照のみ削除します。元の漫画ファイルは残ります。"
  ],
  "只清空 OmiComic 内部引用，不会删除任何原始漫画文件；不会移动、复制或修改任何漫画文件，只会更新 omicomic-data.json 中该书架的 items。": [
    "Clears only OmiComic references. Comic files are not deleted, moved, copied or modified; only this shelf's items in omicomic-data.json are updated.",
    "OmiComic 内の参照のみ空にします。漫画ファイルの削除・移動・コピー・変更は行わず、omicomic-data.json の本棚の items のみ更新します。"
  ],
  "清空": [
    "Clear",
    "空にする"
  ],
  "检测到": [
    "Found",
    "検出："
  ],
  "个路径失效资源。清空只会移除当前书架中的 OmiComic 内部引用， 不会删除、移动、复制或修改任何原始漫画文件，也不会影响收藏、书签、阅读进度或资源信息。": [
    "unavailable resources. Only references in this shelf are removed. Comic files, favorites, bookmarks, reading progress and resource information are unchanged.",
    "件の無効なリソース。本棚内の参照のみ削除します。漫画ファイル、お気に入り、しおり、読書進捗、リソース情報は変更しません。"
  ],
  "清空无效资源记录": [
    "Clear unavailable resource records",
    "無効なリソース記録を削除"
  ],
  "个路径失效资源。清空只会移除 OmiComic 内部 omicomic-data.json 中的相关记录， 不会删除真实漫画文件，不会移动真实漫画文件，也不会复制真实漫画文件。": [
    "unavailable resources. Only related records in omicomic-data.json are removed. Comic files are not deleted, moved or copied.",
    "件の無効なリソース。omicomic-data.json の関連記録のみ削除し、漫画ファイルの削除・移動・コピーは行いません。"
  ],
  "包含最近阅读、收藏、书签、阅读进度、资源信息和书架引用。": [
    "Includes recent history, favorites, bookmarks, reading progress, resource information and shelf references.",
    "履歴、お気に入り、しおり、読書進捗、リソース情報、本棚内の参照が含まれます。"
  ],
  "确认清空": [
    "Confirm clear",
    "空にする"
  ],
  "移除资源库目录": [
    "Remove root folder",
    "ライブラリフォルダーを削除"
  ],
  "将从资源库移除此目录，并清理相关的最近阅读、收藏、书签、阅读进度、资源信息和书架引用；不会删除磁盘中的文件夹或漫画文件。": [
    "Removes this root folder from OmiComic and clears its linked history, favorites, bookmarks, progress, details and shelf references. Actual folders and comic files are kept.",
    "OmiComic からこのルートと関連する履歴、お気に入り、しおり、進捗、情報、本棚参照を削除します。実際のフォルダーと漫画ファイルは残ります。"
  ],
  "删除标签": [
    "Delete tags",
    "タグを削除"
  ],
  "将从 OmiComic 的标签记录中移除这些标签，并从所有资源和书签的 tags 数组中移除； 不会删除任何漫画文件、资源、书签、收藏或阅读进度。": [
    "Removes these tags from OmiComic's tag records and resources and bookmarks. Comic files, resources, bookmarks, favorites and progress are kept.",
    "OmiComic のタグ記録およびリソースとしおりからタグを削除します。漫画ファイル、リソース、しおり、お気に入り、進捗は残ります。"
  ],
  "不再提醒": [
    "Don't ask again",
    "次回から確認しない"
  ],
  "删除选中": [
    "Delete selected",
    "選択項目を削除"
  ],
  "取消当前{0}书签": [
    "Remove bookmark for this {0}",
    "この{0}のしおりを削除"
  ],
  "添加当前{0}书签": [
    "Bookmark this {0}",
    "この{0}にしおりを追加"
  ],
  "关闭进度提示": [
    "Dismiss progress notice",
    "進捗の通知を閉じる"
  ],
  "阅读器控制": [
    "Reader controls",
    "読書コントロール"
  ],
  "轻点画面中央显示或收起工具栏，左右滑动翻页。": [
    "Tap the center to show or hide tools. Swipe left or right to turn pages.",
    "中央をタップしてツールバーを表示・非表示にし、左右にスワイプしてページを送ります。"
  ],
  "阅读模式与方向": [
    "Reading mode and direction",
    "読書モードと方向"
  ],
  "当前纵向阅读，点击切换横向阅读": [
    "Reading vertically; switch to horizontal",
    "縦方向で表示中。横方向に切り替え"
  ],
  "当前横向阅读，点击切换纵向阅读": [
    "Reading horizontally; switch to vertical",
    "横方向で表示中。縦方向に切り替え"
  ],
  "纵向": [
    "Vertical",
    "縦方向"
  ],
  "横向": [
    "Horizontal",
    "横方向"
  ],
  "全景纵向阅读固定为单页，退出后恢复原单双页设置": [
    "Vertical continuous mode uses single pages; your layout is restored on exit",
    "縦の連続表示は単ページです。終了すると元の表示設定に戻ります"
  ],
  "当前双页，点击切换单页": [
    "Two pages; switch to single page",
    "見開き表示中。単ページに切り替え"
  ],
  "当前单页，点击切换双页": [
    "Single page; switch to two pages",
    "単ページ表示中。見開きに切り替え"
  ],
  "双页": [
    "Two pages",
    "見開き"
  ],
  "单页": [
    "Single page",
    "単ページ"
  ],
  "当前从左到右阅读，点击切换为从右到左": [
    "Left to right; switch to right to left",
    "左から右で表示中。右から左に切り替え"
  ],
  "当前从右到左阅读，点击切换为从左到右": [
    "Right to left; switch to left to right",
    "右から左で表示中。左から右に切り替え"
  ],
  "从右到左": [
    "Right to left",
    "右から左"
  ],
  "从左到右": [
    "Left to right",
    "左から右"
  ],
  "缩放模式": [
    "Zoom mode",
    "拡大表示"
  ],
  "关闭全景连环画": [
    "Turn off continuous mode",
    "連続表示をオフ"
  ],
  "开启全景连环画": [
    "Turn on continuous mode",
    "連続表示をオン"
  ],
  "连续": [
    "Continuous",
    "連続"
  ],
  "缩放方式": [
    "Zoom",
    "拡大表示"
  ],
  "全景{0}": [
    "Continuous {0}",
    "連続表示{0}"
  ],
  "普通阅读缩放方式": [
    "Normal reading zoom",
    "通常読書の拡大表示"
  ],
  "沉浸": [
    "Immersive",
    "没入"
  ],
  "拖动进度时显示页面预览": [
    "Show previews while scrubbing",
    "進捗をドラッグ中にプレビューを表示"
  ],
  "点击进度条时不显示页面预览": [
    "Don't show previews when clicking the progress bar",
    "プログレスバーのクリック時はプレビューを表示しない"
  ],
  "上一本：{0}（↑）": [
    "Previous book: {0} (↑)",
    "前の作品：{0}（↑）"
  ],
  "上一本：{0}": [
    "Previous book: {0}",
    "前の作品：{0}"
  ],
  "下一本：{0}（↓）": [
    "Next book: {0} (↓)",
    "次の作品：{0}（↓）"
  ],
  "下一本：{0}": [
    "Next book: {0}",
    "次の作品：{0}"
  ],
  "文档打开失败": [
    "Could not open document",
    "文書を開けません"
  ],
  "正在打开文档…": [
    "Opening document…",
    "文書を開いています…"
  ],
  "阅": [
    "Read",
    "読"
  ],
  "尚未打开图片": [
    "No image open",
    "画像が開かれていません"
  ],
  "请从资源库双击图片或包含图片的文件夹。": [
    "Open an image or image folder from the library.",
    "ライブラリから画像または画像フォルダーを開いてください。"
  ],
  "无法显示当前页": [
    "Cannot display this page",
    "このページを表示できません"
  ],
  "加载失败": [
    "Load failed",
    "読み込みに失敗"
  ],
  "加载中…": [
    "Loading…",
    "読み込み中…"
  ],
  "等待加载…": [
    "Waiting to load…",
    "読み込み待ち…"
  ],
  "重置大小": [
    "Reset zoom",
    "拡大率をリセット"
  ],
  "跳转到章节": [
    "Go to chapter",
    "章へ移動"
  ],
  "跳转到页码": [
    "Go to page",
    "ページへ移動"
  ],
  "窗口操作": [
    "Window controls",
    "ウィンドウ操作"
  ],
  "最小化窗口": [
    "Minimize window",
    "ウィンドウを最小化"
  ],
  "最小化": [
    "Minimize",
    "最小化"
  ],
  "还原窗口": [
    "Restore window",
    "ウィンドウを元に戻す"
  ],
  "最大化窗口": [
    "Maximize window",
    "ウィンドウを最大化"
  ],
  "还原": [
    "Restore",
    "元に戻す"
  ],
  "最大化": [
    "Maximize",
    "最大化"
  ],
  "关闭窗口": [
    "Close window",
    "ウィンドウを閉じる"
  ],
  "关闭": [
    "Close",
    "閉じる"
  ],
  "外观与主题": [
    "Appearance",
    "外観とテーマ"
  ],
  "配色、卡片布局与缩略预览": [
    "Theme, layouts and previews",
    "配色・カード表示・プレビュー"
  ],
  "分页、排序与最近阅读": [
    "Pages, sorting and history",
    "ページ・並び順・読書履歴"
  ],
  "默认阅读": [
    "Reading defaults",
    "読書の既定値"
  ],
  "阅读方式、双页与音量键": [
    "Layout, direction and volume keys",
    "表示形式・方向・音量キー"
  ],
  "漫画阅读设置": [
    "Book reading settings",
    "作品の読書設定"
  ],
  "页面排序与自动阅读速度": [
    "Page order and auto reading",
    "ページの並び順・自動読書"
  ],
  "性能与缓存": [
    "Performance and cache",
    "性能とキャッシュ"
  ],
  "图片缓存、预加载与并发": [
    "Image cache and preloading",
    "画像キャッシュ・先読み"
  ],
  "收藏、书签和历史删除确认": [
    "Confirm deleting saved records",
    "お気に入り・しおり・履歴の削除確認"
  ],
  "关于 OmiComic": [
    "About OmiComic",
    "OmiComic について"
  ],
  "版本与本地阅读": [
    "Version and reading guide",
    "バージョン・使い方"
  ],
  "语言 / Language": [
    "Language",
    "言語 / Language"
  ],
  "雾蓝": [
    "Mist",
    "ミスト"
  ],
  "北境": [
    "Nord",
    "ノルド"
  ],
  "暖沙": [
    "Sand",
    "サンド"
  ],
  "夜色": [
    "Night",
    "ナイト"
  ],
  "网格": [
    "Grid",
    "グリッド"
  ],
  "缩略图与说明": [
    "Thumbnails and details",
    "サムネイルと詳細"
  ],
  "模糊（任一条件）": [
    "Fuzzy (any condition)",
    "あいまい（いずれかの条件）"
  ],
  "精准（全部条件）": [
    "Exact (all conditions)",
    "完全一致（すべての条件）"
  ],
  "名称升序": [
    "Name ascending",
    "名前の昇順"
  ],
  "名称降序": [
    "Name descending",
    "名前の降順"
  ],
  "最新修改": [
    "Newest modified",
    "更新が新しい順"
  ],
  "最早修改": [
    "Oldest modified",
    "更新が古い順"
  ],
  "资源类型": [
    "Resource type",
    "リソースの種類"
  ],
  "删除收藏前确认": [
    "Confirm removing favorites",
    "お気に入りの削除前に確認"
  ],
  "删除书签前确认": [
    "Confirm deleting bookmarks",
    "しおりの削除前に確認"
  ],
  "删除历史前确认": [
    "Confirm deleting history",
    "履歴の削除前に確認"
  ],
  "文件名自然升序": [
    "Filename natural ascending",
    "ファイル名の自然昇順"
  ],
  "文件名自然降序": [
    "Filename natural descending",
    "ファイル名の自然降順"
  ],
  "修改时间升序": [
    "Modified oldest first",
    "更新日時の昇順"
  ],
  "修改时间降序": [
    "Modified newest first",
    "更新日時の降順"
  ],
  "类型": [
    "Type",
    "種類"
  ],
  "页数": [
    "Page count",
    "ページ数"
  ],
  "百分比": [
    "Percentage",
    "パーセント"
  ],
  "细": [
    "Thin",
    "細い"
  ],
  "标准": [
    "Normal",
    "標準"
  ],
  "粗": [
    "Thick",
    "太い"
  ],
  "左右阅读": [
    "Horizontal reading",
    "横方向に読む"
  ],
  "上下阅读": [
    "Vertical reading",
    "縦方向に読む"
  ],
  "适应高度": [
    "Fit height",
    "高さに合わせる"
  ],
  "适应宽度": [
    "Fit width",
    "幅に合わせる"
  ],
  "原始尺寸": [
    "Original size",
    "元のサイズ"
  ],
  "立即显示": [
    "Show immediately",
    "すぐに表示"
  ],
  "{0} 秒": [
    "{0} s",
    "{0} 秒"
  ],
  "{0} 条": [
    "{0} records",
    "{0} 件"
  ],
  "打开路径": [
    "Open location",
    "保存先を開く"
  ],
  "完成排序": [
    "Done sorting",
    "並べ替え完了"
  ],
  "排序": [
    "Sort",
    "並べ替え"
  ],
  "移入书架": [
    "Move into shelf",
    "本棚に移動"
  ],
  "移出书架": [
    "Remove from shelf",
    "本棚から外す"
  ],
  "重置封面": [
    "Reset cover",
    "表紙をリセット"
  ],
  "文件夹": [
    "Folder",
    "フォルダー"
  ],
  "图片": [
    "Image",
    "画像"
  ],
  "压缩包": [
    "Archive",
    "圧縮ファイル"
  ],
  "未知文件": [
    "Unknown file",
    "不明なファイル"
  ],
  "章": [
    "chapters",
    "章"
  ],
  "章节": [
    "Chapter",
    "章"
  ],
  "第 {0} 页": [
    "Page {0}",
    "{0} ページ"
  ],
  "正在显示调整效果": [
    "Showing adjustments",
    "調整後の表示"
  ],
  "正在显示原图": [
    "Showing original",
    "元の画像を表示"
  ],
  "设置保存失败，请重试。": [
    "Could not save settings. Try again.",
    "設定を保存できませんでした。再試行してください。"
  ],
  "缓存清理失败，请重试。": [
    "Could not clear the cache. Try again.",
    "キャッシュを削除できませんでした。再試行してください。"
  ],
  "目录读取失败，请重试。": [
    "Could not read the folder. Try again.",
    "フォルダーを読み込めませんでした。再試行してください。"
  ],
  "开始阅读": [
    "Start reading",
    "読み始める"
  ],
  "操作失败。": [
    "Operation failed.",
    "操作に失敗しました。"
  ],
  "书架已不存在。": [
    "This shelf no longer exists.",
    "この本棚は存在しません。"
  ],
  "收藏已不存在。": [
    "This favorite no longer exists.",
    "このお気に入りは存在しません。"
  ],
  "书签已不存在。": [
    "This bookmark no longer exists.",
    "このしおりは存在しません。"
  ],
  "至少保留一个书架。": [
    "Keep at least one shelf.",
    "本棚を少なくとも 1 つ残してください。"
  ],
  "请选择其他书架。": [
    "Choose another shelf.",
    "別の本棚を選択してください。"
  ],
  "阅读设置读取失败，请重新打开设置。": [
    "Could not load reading settings. Reopen Settings.",
    "読書設定を読み込めませんでした。設定を開き直してください。"
  ],
  "此漫画读取失败，请确认文件仍然存在。": [
    "Could not read this book. Check that the file still exists.",
    "作品を読み込めません。ファイルが存在するか確認してください。"
  ],
  "保存失败，请重试。": [
    "Could not save. Try again.",
    "保存できませんでした。再試行してください。"
  ],
  "操作未完成，请刷新后检查文件状态。": [
    "The operation did not finish. Refresh and check the file.",
    "操作が完了しませんでした。更新してファイルの状態を確認してください。"
  ],
  "目录授权保存失败。": [
    "Could not save folder permission.",
    "フォルダーのアクセス権を保存できません。"
  ],
  "目录读取失败。": [
    "Could not read the folder.",
    "フォルダーを読み込めません。"
  ],
  "目录内容过多，请选择较小的子目录。": [
    "This folder has too many items. Choose a smaller subfolder.",
    "項目が多すぎます。小さいサブフォルダーを選択してください。"
  ],
  "这不是一个目录。": [
    "This is not a folder.",
    "フォルダーではありません。"
  ],
  "此文件提供程序需要先打开漫画才能生成封面。": [
    "Open the book first to generate a cover from this provider.",
    "この提供元では、表紙を生成する前に作品を開く必要があります。"
  ],
  "流式文件提供程序的单本缓存上限为 1 GB，请移至手机本地目录后打开。": [
    "Streamed files have a 1 GB per-book cache limit. Move the file to local phone storage to open it.",
    "ストリーム読み込みは 1 冊あたり 1 GB までです。端末のローカル保存先に移して開いてください。"
  ],
  "本地读取缓存保存失败。": [
    "Could not save the local reading cache.",
    "読み込みキャッシュを保存できません。"
  ],
  "文件内容超过手机端读取上限。": [
    "File contents exceed the mobile reading limit.",
    "ファイル内容がモバイル版の読み込み上限を超えています。"
  ],
  "不支持此文件格式。": [
    "This file format is not supported.",
    "この形式には対応していません。"
  ],
  "未在该文件夹中找到可阅读图片。": [
    "No readable images found in this folder.",
    "このフォルダーに読める画像がありません。"
  ],
  "NO_IMAGES:未在该文件夹中找到可阅读图片。": [
    "NO_IMAGES:No readable images found in this folder.",
    "NO_IMAGES:このフォルダーに読める画像がありません。"
  ],
  "文件服务已关闭。": [
    "The file service is closed.",
    "ファイルサービスは終了しています。"
  ],
  "文件已改变，请刷新目录。": [
    "The file has changed. Refresh the folder.",
    "ファイルが変更されました。フォルダーを更新してください。"
  ],
  "目录中没有图片。": [
    "No images in this folder.",
    "フォルダーに画像がありません。"
  ],
  "图片数据不完整。": [
    "Image data is incomplete.",
    "画像データが不完全です。"
  ],
  "图片尺寸超出上限。": [
    "Image dimensions exceed the limit.",
    "画像サイズが上限を超えています。"
  ],
  "图片解码失败。": [
    "Could not decode the image.",
    "画像をデコードできません。"
  ],
  "封面加载已取消。": [
    "Cover loading was canceled.",
    "表紙の読み込みをキャンセルしました。"
  ],
  "EPUB 缺少书目。": [
    "The EPUB is missing its manifest.",
    "EPUB の書誌情報がありません。"
  ],
  "EPUB 未提供封面图片。": [
    "The EPUB has no cover image.",
    "EPUB に表紙画像がありません。"
  ],
  "不能修改资源库目录，请选择目录中的具体漫画。": [
    "The library root cannot be modified. Select a book within it.",
    "ライブラリのルートは変更できません。中の作品を選択してください。"
  ],
  "请先退出当前漫画的阅读器。": [
    "Close the current book first.",
    "先に現在の作品を閉じてください。"
  ],
  "文件名无效。": [
    "Invalid filename.",
    "ファイル名が無効です。"
  ],
  "请保留原文件扩展名。": [
    "Keep the original file extension.",
    "元の拡張子を保持してください。"
  ],
  "名称没有改变。": [
    "The name has not changed.",
    "名前が変更されていません。"
  ],
  "同名文件或目录已存在。": [
    "A file or folder with this name already exists.",
    "同名のファイルまたはフォルダーが存在します。"
  ],
  "文件提供程序不允许重命名。": [
    "The file provider does not allow renaming.",
    "ファイル提供元が名前の変更を許可していません。"
  ],
  "文件已重命名，但授权保存失败，请重新打开文件。": [
    "The file was renamed, but permission could not be saved. Reopen it.",
    "名前は変更されましたが、アクセス権を保存できませんでした。ファイルを開き直してください。"
  ],
  "文件提供程序不允许删除。": [
    "The file provider does not allow deletion.",
    "ファイル提供元が削除を許可していません。"
  ],
  "未知文件操作。": [
    "Unknown file operation.",
    "不明なファイル操作です。"
  ],
  "EPUB 书目不允许文档类型或未定义实体。": [
    "The EPUB manifest contains unsupported declarations or entities.",
    "EPUB の書誌情報に未対応の宣言または実体が含まれています。"
  ],
  "EPUB 书目结构过大。": [
    "The EPUB manifest is too large.",
    "EPUB の書誌情報が大きすぎます。"
  ],
  "不支持外部电子书资源。": [
    "External ebook resources are not supported.",
    "電子書籍の外部リソースには対応していません。"
  ],
  "电子书路径无效。": [
    "Invalid ebook path.",
    "電子書籍のパスが無効です。"
  ],
  "打开的文档过多，请先返回资源库。": [
    "Too many documents are open. Return to the library first.",
    "開いている文書が多すぎます。先にライブラリに戻ってください。"
  ],
  "EPUB 章节过多。": [
    "The EPUB has too many chapters.",
    "EPUB の章数が多すぎます。"
  ],
  "EPUB 没有可阅读章节。": [
    "The EPUB has no readable chapters.",
    "EPUB に読める章がありません。"
  ],
  "章节不存在。": [
    "The chapter does not exist.",
    "章が存在しません。"
  ],
  "文件不存在或目录授权已失效。": [
    "The file is missing or folder permission has expired.",
    "ファイルが存在しないか、フォルダーのアクセス権が失効しています。"
  ],
  "文档已关闭。": [
    "The document is closed.",
    "文書は閉じられています。"
  ],
  "目录授权已失效或不允许修改，请重新添加目录并授予访问权限。": [
    "Folder permission expired or changes are not allowed. Add the folder again and grant access.",
    "フォルダーのアクセス権が無効か、変更が許可されていません。追加し直してアクセスを許可してください。"
  ],
  "文件不存在或不可读取，请刷新目录。": [
    "The file is missing or unreadable. Refresh the folder.",
    "ファイルが存在しないか読み込めません。フォルダーを更新してください。"
  ],
  "本地文件操作失败。": [
    "Local file operation failed.",
    "ローカルファイルの操作に失敗しました。"
  ],
  "文件选择窗口已打开。": [
    "The file picker is already open.",
    "ファイル選択画面は既に開いています。"
  ],
  "无法打开系统文件选择器。": [
    "Could not open the system file picker.",
    "システムのファイル選択画面を開けません。"
  ],
  "此压缩包已加密，暂不支持密码漫画。": [
    "Encrypted archives are not supported.",
    "暗号化された圧縮ファイルには対応していません。"
  ],
  "压缩包读取失败，文件可能损坏或使用了不支持的压缩方式。": [
    "Could not read the archive. It may be damaged or use an unsupported compression method.",
    "圧縮ファイルを読み込めません。破損または未対応の圧縮方式の可能性があります。"
  ],
  "压缩包条目过多。": [
    "The archive has too many entries.",
    "圧縮ファイルの項目が多すぎます。"
  ],
  "压缩包展开内容超过手机端读取上限。": [
    "Expanded archive contents exceed the mobile reading limit.",
    "展開後の内容がモバイル版の読み込み上限を超えています。"
  ],
  "压缩包中存在重复的图片路径。": [
    "The archive contains duplicate image paths.",
    "圧縮ファイルに重複する画像パスがあります。"
  ],
  "压缩包图片已不存在或超出读取上限。": [
    "The archive image is missing or exceeds the reading limit.",
    "圧縮ファイル内の画像が存在しないか、上限を超えています。"
  ],
  "压缩包图片已不存在。": [
    "The archive image no longer exists.",
    "圧縮ファイル内の画像が存在しません。"
  ],
  "压缩包内容已改变，请重新打开漫画。": [
    "The archive has changed. Reopen the book.",
    "圧縮ファイルが変更されました。作品を開き直してください。"
  ],
  "压缩包没有可阅读图片。": [
    "No readable images in this archive.",
    "圧縮ファイルに読める画像がありません。"
  ],
  "此压缩包需要先打开漫画才能生成封面。": [
    "Open this archive first to generate its cover.",
    "この圧縮ファイルの表紙を生成するには、先に作品を開いてください。"
  ],
  "电子书章节或图片过大。": [
    "The ebook chapter or image is too large.",
    "電子書籍の章または画像が大きすぎます。"
  ],
  "电子书章节或图片不存在。": [
    "The ebook chapter or image is missing.",
    "電子書籍の章または画像がありません。"
  ],
  "压缩包图片数据不完整。": [
    "Archive image data is incomplete.",
    "圧縮ファイル内の画像データが不完全です。"
  ],
  "阅读请求已取消。": [
    "Reading request canceled.",
    "読み込み要求をキャンセルしました。"
  ],
  "清晰图预读暂未完成。": [
    "Clear image preloading is not ready yet.",
    "鮮明な画像の先読みはまだ完了していません。"
  ],
  "清晰图预读已取消或失败。": [
    "Clear image preloading was canceled or failed.",
    "鮮明な画像の先読みをキャンセルしたか、失敗しました。"
  ],
  "图片过大，请降低阅读图片缓存后重试。": [
    "The image is too large. Reduce the reading image cache and try again.",
    "画像が大きすぎます。読書画像のキャッシュ容量を減らして再試行してください。"
  ],
  "已取消": [
    "Canceled",
    "キャンセル済み"
  ],
  "此页清晰图加载失败，请重新打开漫画重试。": [
    "Could not load the clear image. Reopen the book to retry.",
    "鮮明な画像を読み込めませんでした。作品を開き直して再試行してください。"
  ],
  "预览生成失败。": [
    "Could not generate the preview.",
    "プレビューを生成できません。"
  ],
  "图片无法解码。": [
    "The image cannot be decoded.",
    "画像をデコードできません。"
  ],
  "PNG 区域无法读取。": [
    "Could not read the PNG region.",
    "PNG の領域を読み込めません。"
  ],
  "PNG 图片无法缩放。": [
    "Could not resize the PNG.",
    "PNG を拡大縮小できません。"
  ],
  "PNG 图片数据无法读取。": [
    "Could not read PNG image data.",
    "PNG の画像データを読み込めません。"
  ],
  "文件提供程序未返回文件。": [
    "The provider returned no file.",
    "提供元からファイルが返されませんでした。"
  ],
  "文件读取范围无效。": [
    "Invalid file read range.",
    "ファイルの読み込み範囲が無効です。"
  ],
  "文档读取范围无效。": [
    "Invalid document read range.",
    "文書の読み込み範囲が無効です。"
  ],
  "ZIP64 文件过大。": [
    "The ZIP64 file is too large.",
    "ZIP64 ファイルが大きすぎます。"
  ],
  "ZIP 目录或图片数据不完整。": [
    "ZIP directory or image data is incomplete.",
    "ZIP のディレクトリまたは画像データが不完全です。"
  ],
  "暂不支持分卷 ZIP。": [
    "Split ZIP archives are not supported.",
    "分割 ZIP には対応していません。"
  ],
  "ZIP64 目录缺失。": [
    "ZIP64 directory is missing.",
    "ZIP64 のディレクトリがありません。"
  ],
  "ZIP64 分卷或目录无效。": [
    "Invalid ZIP64 volume or directory.",
    "ZIP64 のボリュームまたはディレクトリが無効です。"
  ],
  "ZIP64 目录无效。": [
    "Invalid ZIP64 directory.",
    "ZIP64 のディレクトリが無効です。"
  ],
  "ZIP 目录损坏。": [
    "The ZIP directory is damaged.",
    "ZIP のディレクトリが破損しています。"
  ],
  "ZIP 附加信息损坏。": [
    "ZIP extra fields are damaged.",
    "ZIP の追加情報が破損しています。"
  ],
  "ZIP64 大小缺失。": [
    "ZIP64 size is missing.",
    "ZIP64 のサイズがありません。"
  ],
  "ZIP64 长度缺失。": [
    "ZIP64 length is missing.",
    "ZIP64 の長さがありません。"
  ],
  "ZIP64 位置缺失。": [
    "ZIP64 offset is missing.",
    "ZIP64 の位置情報がありません。"
  ],
  "ZIP 图片索引已失效，请刷新目录。": [
    "The ZIP image index has expired. Refresh the folder.",
    "ZIP 画像のインデックスが無効です。フォルダーを更新してください。"
  ],
  "ZIP 图片数据不完整。": [
    "ZIP image data is incomplete.",
    "ZIP の画像データが不完全です。"
  ],
  "ZIP 图片展开长度不符。": [
    "ZIP image size does not match.",
    "ZIP 画像の展開後サイズが一致しません。"
  ],
  "ZIP 图片校验失败。": [
    "ZIP image checksum failed.",
    "ZIP 画像の検証に失敗しました。"
  ],
  "，第 {0} {1}，共 {2} {3}": [
    ", {1} {0} of {2} {3}",
    "、{0} {1}／全 {2} {3}"
  ],
  "确认移除选中的 {0} 个临时引用？": [
    "Remove {0} selected temporary references?",
    "選択した {0} 件の一時参照を削除しますか？"
  ],
  "确认移除选中的 {0} 条收藏记录？": [
    "Remove {0} selected favorites?",
    "選択した {0} 件のお気に入りを削除しますか？"
  ],
  "确认删除选中的 {0} 条书签？": [
    "Delete {0} selected bookmarks?",
    "選択した {0} 件のしおりを削除しますか？"
  ],
  "确认从当前书架移除选中的 {0} 个资源？": [
    "Remove {0} selected items from this shelf?",
    "選択した {0} 件をこの本棚から外しますか？"
  ],
  "确认删除选中的 {0} 条最近阅读记录？": [
    "Delete {0} selected recent reading records?",
    "選択した {0} 件の読書履歴を削除しますか？"
  ],
  "只删除临时存放中的引用，原文件、标签、收藏、书签和阅读进度均保留。": [
    "Only temporary references are removed. Files, tags, favorites, bookmarks and reading progress are kept.",
    "一時参照だけを削除します。元のファイル、タグ、お気に入り、しおり、読書位置は保持されます。"
  ],
  "此操作不会删除磁盘中的真实文件，也不会删除阅读进度、书签或最近阅读记录。": [
    "Files, reading progress, bookmarks and recent reading records are kept.",
    "元のファイル、読書位置、しおり、読書履歴は保持されます。"
  ],
  "此操作不会删除磁盘中的真实文件，也不会删除阅读进度、收藏或最近阅读记录。": [
    "Files, reading progress, favorites and recent reading records are kept.",
    "元のファイル、読書位置、お気に入り、読書履歴は保持されます。"
  ],
  "只移除当前书架中的内部引用，不会删除原始漫画文件、收藏、书签或阅读进度。": [
    "Only references on this shelf are removed. Files, favorites, bookmarks and reading progress are kept.",
    "この本棚の参照だけを削除します。元のファイル、お気に入り、しおり、読書位置は保持されます。"
  ],
  "此操作不会删除磁盘中的真实文件，也不会删除阅读进度、收藏或书签。": [
    "Files, reading progress, favorites and bookmarks are kept.",
    "元のファイル、読書位置、お気に入り、しおりは保持されます。"
  ],
  "阅读工具栏 3 秒自动隐藏": [
    "Auto-hide reading controls after 3 seconds",
    "読書ツールバーを3秒後に自動で隠す"
  ],
  "宽屏自动适配": ["Adapted to wide screen", "ワイド画面に自動調整"],
  "资源列表悬浮操作": ["Floating library actions", "一覧のフローティング操作"],
  "选择操作": ["Selection actions", "選択操作"],
  "搜索当前资源库": ["Search current library", "現在のライブラリを検索"],
  "搜索当前资源库、备注或标签": ["Search current library, notes or tags", "現在のライブラリ・メモ・タグを検索"],
  "正在搜索资源库…": ["Searching the library…", "ライブラリを検索中…"],
  "搜索范围包括当前资源库的全部子目录。": ["Search includes every subfolder of the current library.", "現在のライブラリ内の全サブフォルダーを検索します。"],
  "正在准备可阅读资源…": ["Preparing readable resources…", "読めるリソースを準備中…"],
  "切换资源库或添加资源后再试。": ["Try another library or add resources.", "ライブラリを切り替えるか、リソースを追加してください。"],
  "回到顶部": ["Back to top", "先頭へ戻る"],
  "漫画名过长时单行滚动显示": ["Scroll long single-line titles", "長い作品名を1行でスクロール表示"],
  "合集文件夹不能直接加入书架，请进入目录选择具体漫画。": [
    "Collection folders cannot be added directly to a shelf. Open the folder to pick individual books.",
    "コレクションフォルダーは直接本棚に追加できません。フォルダー内の作品を選択してください。"
  ],
  "快捷键": ["Shortcuts", "ショートカット"],
  "自定义阅读器与资源库快捷键": ["Customize reader and library shortcuts", "リーダーとライブラリのショートカットを設定"],
  "阅读器快捷键": ["Reader shortcuts", "リーダーのショートカット"],
  "未指定的快捷键默认留空；方向键、空格、PageUp/PageDown 与 Esc 保留默认操作": [
    "Unspecified actions stay empty by default; Arrow keys, Space, PageUp/PageDown and Esc keep default behavior",
    "未指定の操作は既定で空欄です。矢印・Space・PageUp/PageDown・Esc は通常操作を維持します"
  ],
  "资源库快捷键": ["Library shortcuts", "ライブラリのショートカット"],
  "支持直接切换栏目、检索与刷新": ["Quickly switch views, search and refresh", "ビュー切り替え・検索・更新を素早く操作"],
  "详情页快捷键": ["Detail page shortcuts", "詳細ページのショートカット"],
  "在漫画详情页开启时生效": ["Active while a comic detail page is open", "詳細ページを開いているときに有効"],
  "点击按键框后按下目标快捷键即可绑定；按 Backspace / Delete 清空，按 Esc 取消录制。": [
    "Click a key box and press your shortcut to bind. Press Backspace/Delete to clear, Esc to cancel.",
    "キー枠をクリックしてショートカットを押します。Backspace/Delete で解除、Esc でキャンセル。"
  ],
  "请按下按键…": ["Press keys…", "キーを押してください…"],
  "未设置": ["Unset", "未設定"],
  "清空快捷键": ["Clear shortcut", "ショートカットを解除"],
  "{0}快捷键": ["{0} shortcut", "{0} のショートカット"],
  "清除{0}快捷键": ["Clear {0} shortcut", "{0} のショートカットを解除"],
  "已将快捷键从“{0}”移至“{1}”": ["Moved shortcut from \"{0}\" to \"{1}\"", "ショートカットを「{0}」から「{1}」へ移動しました"],
  "切换沉浸模式": ["Toggle immersive mode", "没入モードを切り替え"],
  "上一本漫画": ["Previous comic", "前の作品"],
  "下一本漫画": ["Next comic", "次の作品"],
  "跳到首页": ["Jump to first page", "最初のページへ"],
  "跳到尾页": ["Jump to last page", "最後のページへ"],
  "上一页（附加）": ["Previous page (extra)", "前のページ（追加）"],
  "下一页（附加）": ["Next page (extra)", "次のページ（追加）"],
  "添加或取消书签": ["Toggle bookmark", "しおりを追加・解除"],
  "打开或关闭章节目录": ["Toggle outline", "目次を切り替え"],
  "切换横向 / 纵向阅读": ["Toggle reading flow", "横・縦読みを切り替え"],
  "切换单页 / 双页": ["Toggle single / spread", "単ページ・見開きを切り替え"],
  "切换阅读翻页方向": ["Toggle reading direction", "ページ送り方向を切り替え"],
  "开启或关闭全景连环画": ["Toggle panorama strip", "パノラマ表示を切り替え"],
  "开启或关闭跨页拆分": ["Toggle wide-page split", "見開き分割を切り替え"],
  "开始或暂停自动阅读": ["Toggle auto-read", "自動ページ送りを切り替え"],
  "放大画面": ["Zoom in", "拡大"],
  "缩小画面": ["Zoom out", "縮小"],
  "重置画面缩放": ["Reset zoom", "拡大率をリセット"],
  "向左旋转 90°": ["Rotate left 90°", "左に90°回転"],
  "向右旋转 90°": ["Rotate right 90°", "右に90°回転"],
  "重置旋转角度": ["Reset rotation", "回転をリセット"],
  "缩放：适应窗口": ["Fit to window", "画面に合わせる"],
  "缩放：适应宽度": ["Fit to width", "幅に合わせる"],
  "缩放：适应高度": ["Fit to height", "高さに合わせる"],
  "缩放：原始尺寸": ["Original size", "原寸表示"],
  "打开或关闭阅读设置": ["Toggle reader settings", "読書設定を切り替え"],
  "返回资源库": ["Back to library", "ライブラリへ戻る"],
  "聚焦搜索框": ["Focus search", "検索欄にフォーカス"],
  "列表上一页": ["Previous library page", "前のページ（一覧）"],
  "列表下一页": ["Next library page", "次のページ（一覧）"],
  "打开或关闭标签筛选": ["Toggle tag filter", "タグ絞り込みを切り替え"],
  "开启或关闭随机浏览": ["Toggle random browse", "ランダム表示を切り替え"],
  "打开应用设置": ["Open app settings", "アプリ設定を開く"],
  "切换到资源库": ["Go to Library", "ライブラリへ"],
  "切换到书架": ["Go to Bookshelf", "本棚へ"],
  "切换到收藏": ["Go to Favorites", "お気に入りへ"],
  "切换到书签": ["Go to Bookmarks", "しおりへ"],
  "切换到最近阅读": ["Go to Recent", "最近読んだ作品へ"],
  "返回首页": ["Go to Home", "ホームへ戻る"],
  "详情页收藏 / 取消收藏": ["Toggle favorite on detail page", "詳細ページでお気に入り切り替え"],
  "详情页开始 / 继续阅读": ["Start/continue reading on detail page", "詳細ページから読み始める"],
  "详情页打开所在目录": ["Open folder from detail page", "詳細ページから保存先を開く"],
  "详情页加入书架": ["Add to shelf from detail page", "詳細ページから本棚へ追加"],
  "记住上次浏览位置": ["Remember last browse position", "前回の閲覧位置を記憶"],
  "图片像素过高，当前设备内存不足以解码。": ["This image's resolution is too high to decode with the available memory on this device.", "画像の解像度が高すぎるため、現在の端末メモリではデコードできません。"],
  "当前图片过大，暂时无法安全预览。": ["This image is too large to preview safely right now.", "この画像は大きすぎるため、現在安全にプレビューできません。"],
  "当前设备内存紧张，已跳过后台预读。": ["Memory is low; background preloading was skipped.", "メモリ不足のため、バックグラウンドの先読みをスキップしました。"],
  "PDF 文件超过 8 GB 安全上限。": ["PDF file exceeds the 8 GB safety limit.", "PDF ファイルが 8 GB の安全上限を超えています。"]
};
