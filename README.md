# yu-tong runner

使用 Node.js 22.12 或更新版本。在專案目錄執行 `npm ci --include=dev` 安裝 Vite 和鎖定版本的相依套件。

- `npm run dev` 啟動 Vite，開啟終端機顯示的網址即可開發前端。成績保存在該瀏覽器。直接開啟 `public/index.html` 也能離線遊玩。
- `npm start` 先建置再啟動 Node.js，開啟 <http://127.0.0.1:8000> 可測試 SQLite 共用排行榜。
- `npm run build` 將 `public/` 建置至 `dist/`。每次會清空此輸出目錄。首頁每次重新驗證，JS、CSS、圖片及音訊的網址含內容雜湊。請勿在 CDN 強制快取首頁。

正式建置時，Vite 使用 Sharp 將首頁、角色與校服 PNG 轉為 WebP，保留原尺寸與透明度。`art.js` 內的素材圖會獨立輸出為無損 WebP，避免影響像素去背。原始檔維持不變。首頁的載入百分比依六張圖片完成解碼的數量計算。

要讓不同裝置共用成績，請將服務部署在玩家能連到的主機上。`HOST` 和 `PORT` 可設定監聽位址及連接埠。

遊戲的對局與限流紀錄共用 `data/yu-tong-runner.sqlite`。若此檔案尚未建立，服務會依序尋找並沿用舊版的 `longgang-runner.sqlite`、`rank.sqlite` 或 `leaderboard.sqlite`。可用 `RUNNER_DB` 指定其他資料庫路徑。部署時請使用持久化磁碟。

## 程式結構

- `public/js/main.js` 負責畫面切換、開局、結算及主迴圈。
- `public/js/rules.js` 提供前後端共用的速度、碰撞間距與計分參數。
- `public/js/simulation.js` 與 `obstacles.js` 負責每局物理、碰撞、道具、難度及計分。
- `public/js/render.js` 和 `sprites.js` 負責畫布繪製與素材初始化。
- `public/js/controls.js`、`audio.js`、`rank.js`、`storage.js` 分別管理操作、音訊、排行榜與本機紀錄。
- `public/rank.css` 負責排行榜的版面、獎牌與上榜動畫。
- `server.mjs` 負責 HTTP、SQLite 和限流，`server/score.mjs` 依伺服器記錄的遊玩時間驗證成績。

瀏覽器透過 `window.Runner` 註冊各功能，讓直接開啟 HTML 和 Vite 建置共用同一份程式。新增模組時需在 `public/index.html` 的 `main.js` 前加入對應的 defer script。

## 在 Ubuntu 上用 Caddy 部署

一台 AWS Lightsail 或 EC2 即可。Caddy 提供圖片、音樂、JavaScript 和 CSS，並將首頁、`/runs`、`/scores`、`/rank` 轉給 Node.js。首頁經過 Node.js 才會啟用共用排行榜。

1. 將網域的 DNS A 記錄指向主機的固定 IPv4。開放 TCP 80、443，SSH 22 限管理用 IP。Node.js 只監聽 `127.0.0.1:8000`，不用對外開放。
2. 在主機上安裝系統層級的 [Node.js 24 LTS](https://nodejs.org/en/download)，確認 `/usr/bin/node` 或 `/usr/local/bin/node` 可用。在專案根目錄執行以下指令。
3. `deploy/` 內的 `.example` 檔案是部署範本。以下指令會在 Ubuntu 24.04 上以正式檔名安裝設定。首次安裝前，請將 `run.example.com` 改為實際網域。

```sh
DOMAIN=run.example.com
sudo apt update
sudo apt install caddy
npm ci --include=dev && npm run build
sudo install -d /opt/yu-tong-runner/server /opt/yu-tong-runner/public/js
sudo install -m 644 server.mjs /opt/yu-tong-runner/
sudo install -m 644 server/score.mjs /opt/yu-tong-runner/server/
sudo install -m 644 public/js/rules.js /opt/yu-tong-runner/public/js/
sudo cp -R dist /opt/yu-tong-runner/
sudo install -m 644 deploy/yu-tong-runner.service.example /etc/systemd/system/yu-tong-runner.service
sudo systemctl daemon-reload
sudo systemctl enable --now yu-tong-runner
curl -fsS http://127.0.0.1:8000/rank

sed "s/run.example.com/$DOMAIN/g" deploy/Caddyfile.example | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

以上指令會取代預設 Caddyfile。若主機已有其他網站，請將本站設定加入現有檔案。DNS 生效後，[Caddy 會自動申請及續期 HTTPS 憑證](https://caddyserver.com/docs/automatic-https)，並將 HTTP 轉向 HTTPS。簽發完成後，執行 `curl -fsS "https://$DOMAIN/rank"` 確認排行榜回傳 JSON。

systemd 負責開機啟動和異常重啟，SQLite 存在 `/var/lib/yu-tong-runner/yu-tong-runner.sqlite`。使用上述範本時，更新前先重新建置，再複製 `server.mjs`、`server/score.mjs`、`public/js/rules.js` 和 `dist/`，最後執行 `sudo systemctl restart yu-tong-runner`。

### Lightsail 直接從 ~/run 執行

若 systemd 已直接執行專案內的 `server.mjs`，無需複製到 `/opt`。首次切換時，若 Caddy 自行處理 `/assets/*`，請將該站的靜態根目錄從 `public` 改為 `dist`，確認 Caddy 有讀取權限並重新載入。若所有請求都反向代理到 Node.js，沿用原設定即可。

```sh
cd ~/run &&
git pull --ff-only &&
npm ci --include=dev &&
npm run build &&
sudo systemctl restart yu-tong-runner
```

## 跑酷規則

- 一局沒有倒數限制，愛心歸零才結束。連續跑 30 秒，基礎跑速會從 185 升到 425。撞牆後回到 185，重新加速。
- 每跑 15,000 個距離單位會遇到一台販賣機，碰到可補一顆心，最多三顆。戴上耳機後進入 FEVER，持續 5 秒。期間無敵，跑速為當下基礎跑速的 1.5 倍，撞碎牆壁可保留累積的跑速。
- 所有牆都能跳過。懸空牆和升降牆也可以按住「蹲」通過。跳躍一次約 0.85 秒，最高點離地 68 個遊戲單位。
- 跑滿 30 秒後，黑氣泡會朝玩家飛來。攻擊間隔最短為 3.5 秒，達到 10,000、15,000、20,000 分後依序縮短為 3.1、2.7、2.3 秒。達到 10,000 分後會提前安排連續高牆，15,000 分後會交替出現雙連牆與三連牆。

## 排行榜規則

- `POST /runs` 建立局號，將姓名與班級綁定本局及瀏覽器工作階段。未結算的局號有效 24 小時。回應附上開局時其他玩家最高分的升冪陣列，供本局超越提示使用。結算後重新讀取排行榜。
- 本局首次從前 10 名之外擠進前 10 名時，畫面上方會特別提示。追平分數不算超越，扣分後再次進入前 10 名也不會重複提示。
- `POST /scores` 使用原工作階段送出局號和分數。同一局重送相同分數會收到原結果，改分則會收到 HTTP 409。
- 首次結算時，伺服器用開局到收到請求的時間，考慮生命、受傷保護、FEVER、跑速、道具間距及連擊獎勵，估計可取得的最高分。過早結算或超過上限回傳 HTTP 422，不寫入成績。暫停及網路延遲也計入經過時間，這項檢查只能排除明顯不合理的成績，無法驗證逐次操作。
- `GET /rank` 傳回前 10 名。同班同名只列個人最高分。姓名與班級由玩家自行填寫，分數由遊戲前端提供。
- 首頁排行榜以金、銀、銅牌標出前三名。結算後查看排行榜時，只有本局成績實際上榜才會顯示名次獎盃並施放彩炮。翻頁不會重播，開啟「減少動態效果」時保留靜態獎盃。
- `GET /rank?page=2` 取得第 11 至 20 名。每頁 10 名，回傳目前頁碼、總頁數、起始偏移量及成績。使用 `GET /rank?entry=局號` 可直接查詢該筆最高分所在頁。
- 每個工作階段每個曆分鐘可開局 8 次、結算 8 局。後端另對每個來源 IP 每分鐘最多接受 360 次開局與送分請求，超額時回傳 HTTP 429，並透過 `Retry-After` 告知等待秒數。
- 預設依直接連線的 IP 計算。systemd 服務會設定 `TRUST_PROXY=1`，讓後端只接受來自 `127.0.0.1` 的代理所提供的 `X-Real-IP`。Caddy 會用連線來源 IP 覆寫此欄位。共用同一個對外 IP 的玩家仍會共用該 IP 的額度。

執行 `npm test` 可檢查跳躍、障礙、音樂變速、名次提示、成績驗證與排行榜。

## 背景音樂

音樂預設開啟，進入首頁時會嘗試播放。若瀏覽器限制自動播放，首次點擊或按鍵後開始播放。點選 ♫ 可切換音樂和音效，瀏覽器會記住靜音設定。遊戲暫停或切到其他分頁時，配樂也會暫停。

每吃到一顆白色氣泡就播放一次固定音高的短音。音效改編自 EZduzziteh 的 [Pop sounds](https://opengameart.org/content/pop-sounds-0)（CC0），將 `pop3.wav` 剪短、調音後存放於 `public/assets/sounds/`。

以下曲目皆以 [CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.zh-hant) 釋出，遊戲使用的 MP3 存在 `public/assets/music/`，已調整音量及剪輯長度。

- 首頁、結算與排行榜共用 TinyWorlds 的 [Happy Adventure](https://opengameart.org/content/happy-adventure-loop)。
- 跑酷時循環播放 Zane Little Music 的 [Flowerbed Fields](https://opengameart.org/content/flowerbed-fields-loop)。播放速度隨跑速從 1.08 倍加快至 1.25 倍，進入 FEVER 時加快至 1.35 倍，結束後回到當下跑速對應的節奏。播放時保留原曲音高。
