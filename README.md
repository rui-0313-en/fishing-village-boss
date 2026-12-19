# 漁村老闆模擬遊戲

## 本機執行
1. 安裝 Node.js 18 或更新版本。
2. 在此資料夾執行 `npm install`。
3. 執行 `npm start`。
4. 瀏覽器開啟 `http://localhost:3000`。

## 部署到 Render
1. 將本資料夾內容上傳到 GitHub repository。
2. 在 Render 選擇 New → Web Service，連接該 repository。
3. Runtime 選 Node，Build Command 填 `npm install`，Start Command 填 `npm start`。
4. 部署完成後使用 Render 提供的網址。老師建立房間，六組使用同一網址輸入房間代碼加入。

## 遊戲規則
- 6 組、每組初始 20 隻魚、魚場上限 30 隻、共 9 回合。
- 每回合 30 秒；六組全數提交即提前結算；逾時未提交視為捕撈 0 隻。
- 市價 `max(1, floor(20 - 0.6 × 全村捕撈量))`。
- 捕撈後販售；第 1–8 回合繁殖 `floor(剩餘魚數 / 2)`，上限 30；第 9 回合不繁殖。
- 最終分數 = 累積金幣 + 最終剩餘魚數 × 2。

## 注意
目前房間狀態存放在 Node 程序記憶體中，適合單一課堂、單一伺服器執行個遊戲房間。若伺服器重新部署或重啟，進行中的房間會清除。正式長期使用可再加入資料庫持久化與老師重連驗證。
