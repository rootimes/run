# yu-tong runner

共用排行榜需要 Node.js 22.12 或更新版本。在專案目錄執行 `npm start`，用瀏覽器開啟 <http://127.0.0.1:8000>。後端從 `public/` 提供前端頁面、程式和遊戲素材。直接開啟 `public/index.html` 可玩本機版，成績存在該瀏覽器。

要讓不同裝置共用成績，請將服務部署在玩家能連到的主機上。`HOST` 和 `PORT` 可設定監聽位址及連接埠。

遊戲的對局與限流紀錄共用 `data/yu-tong-runner.sqlite`。若此檔案尚未建立，服務會依序尋找並沿用舊版的 `longgang-runner.sqlite`、`rank.sqlite` 或 `leaderboard.sqlite`。可用 `RUNNER_DB` 指定其他資料庫路徑。部署時請使用持久化磁碟。

## 排行榜規則

- `POST /runs` 建立局號，將姓名與班級綁定本局及瀏覽器工作階段。未結算的局號有效 24 小時。
- `POST /scores` 使用原工作階段送出局號和分數。同一局重送相同分數會收到原結果，改分則會收到 HTTP 409。
- `GET /rank` 傳回前 10 名。同班同名只列個人最高分。姓名與班級由玩家自行填寫，分數由遊戲前端提供。
- 每個工作階段每個曆分鐘可開局 8 次、結算 8 局。後端另對每個來源 IP 每分鐘最多接受 360 次開局與送分請求，超額時回傳 HTTP 429，並透過 `Retry-After` 告知等待秒數。透過反向代理部署時，這個 IP 是直接連到後端的代理位址。

執行 `npm test` 可檢查重送、限流與排行榜排序。

## 背景音樂

首次點擊或按鍵後開始播放。點選 ♫ 可切換音樂，瀏覽器會記住靜音設定。遊戲暫停或切到其他分頁時，配樂也會暫停。

以下曲目皆以 [CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.zh-hant) 釋出，遊戲使用的 MP3 存在 `public/assets/music/`，已調整音量及剪輯長度。

- 首頁、結算與排行榜共用 TinyWorlds 的 [Happy Adventure](https://opengameart.org/content/happy-adventure-loop)。
- 跑酷時循環播放 Zane Little Music 的 [Flowerbed Fields](https://opengameart.org/content/flowerbed-fields-loop)。
- 耳機加速時播放 Zane Little Music 的 [Rhythm Factory](https://opengameart.org/content/rhythm-factory) 片段，從原曲約第 40 秒開始，長度 8 秒。
