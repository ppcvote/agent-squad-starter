# AI 小隊起手包

丟一句話進去，結案之前先看見少了哪一步。這裡是一組帶幾個 AI 一起做事用的檔案：工作單、交件、審查、上線，再加一支檢查程式，有步驟沒做就不讓你結案。

English: [README.md](README.md)

> 狀態：v0.1。流程來自 Ultra Lab 平常的做法。檢查程式是為這個 repo 新寫的，還沒有外部的人審過。

## 它擋什麼

| 常出的錯 | 檢查程式怎麼擋 |
|---|---|
| AI 只回一句「做好了，看起來沒問題」 | 工作單上每個條件都要有自己的一行證據，常見的空話不算 |
| 沒測，也沒告訴你 | 可以寫 not tested（沒測），但這件事就還不能結 |
| 自己審自己 | 審查和執行不能是同一個名字 |
| 審完又偷偷改 | 審查上有一組指紋，對應工作單、交件和證據檔案。任何一個改了，這次審查就作廢 |
| 上線之後退不回去 | 上線前要有備份和試跑，結案前要有人看過線上真的那一份 |
| 碰到錢、使用者資料、對外承諾 | 要有一個人的名字在上面 |
| 答應的事不知不覺忘了 | 每件事在帳本上都有到期日，改日期要寫原因 |

## 先試一次

需要 Node.js 18 以上。不用安裝其他東西，檢查程式不叫模型，也不連網路。

```
git clone https://github.com/ppcvote/agent-squad-starter
cd agent-squad-starter
node kit.mjs check holiday-notice --root examples/finished
node kit.mjs check holiday-notice --root examples/blocked
```

第一個範例每一關都過。第二個是同一張工作單配上敷衍的交件，會被擋下來：

```
ok      order
BLOCKED delivery
        - [A1] says pass but shows no evidence
        - [A3] needs exactly one evidence line, found 0
        - evidence file not found: notice.txt; put one path after "file:" and any note after the next "|"
```

意思是：A1 寫了過卻沒有證據，A3 沒有交代，證據指到的檔案不存在。兩個範例都是編的。

## 跑你的第一件事

1. 用一句話開一件事：

   ```
   node kit.mjs new price-page "價格頁過期了，改成現在的" --due 2027-01-15 --lang zh-TW
   ```

2. 把 [SQUAD.zh-TW.md](SQUAD.zh-TW.md) 的「指揮」提示貼給一個 AI，它會填好 `jobs/price-page/ORDER.md`。
3. 把「執行」提示貼給一個 AI，它做完會填 `DELIVERY.md`。
4. 開一個新對話，貼「審查」提示，讓它填 `REVIEW.md`。
5. 工作單寫了 `Ships: yes`，或會碰到錢、使用者資料、對外承諾的，`GOLIVE.md` 由你自己填。上線前先跑 `node kit.mjs check price-page ship`。
6. 跑 `node kit.mjs close price-page`。可以結就結，不能結會告訴你少了什麼。

中途想知道卡在哪裡，隨時跑 `node kit.mjs check price-page`。

每件事的紀錄放在 `jobs/` 和 `ledger.jsonl`，git 會略過這兩個，不會不小心跟著公開出去。執行的提示也會叫 AI 把成品存在 `jobs/<id>/`。你存在這個資料夾其他地方的檔案，git 不會略過。想放別的地方，每個指令後面加 `--root <資料夾>`。

## 指令

| 指令 | 做什麼 |
|---|---|
| `new <id> "<一句話>" --due YYYY-MM-DD` | 開一件事。加 `--lang zh-TW` 用繁體中文範本 |
| `check <id> [關卡]` | 檢查到某一關：`order`、`delivery`、`review`、`ship`、`close` |
| `close <id>` | 每一關都過才結案 |
| `defer <id> YYYY-MM-DD --why "<原因>"` | 改帳本上的到期日 |
| `drop <id> --why "<原因>"` | 決定不做，留下紀錄 |
| `patrol` | 列出還沒結的事，和各自卡在哪裡 |

結束碼 0 是沒事，1 是被擋或有事情過期，2 是指令打錯。巡檢看的是帳本上的日期，不是 `ORDER.md` 上的。

程式印出來的訊息目前只有英文。

## 從小的開始

不用第一天就全部用上。先做審查：東西出去之前，讓做的人以外的另一個看過。再來是帳本。多個 AI 可以最後再說。

如果你只是偶爾請 AI 寫個草稿，出錯也沒有代價，這些都用不到。

## 做不到的事

- 檢查程式只看寫下來的東西，認得的空話也只有一小份清單。證據是不是真的、審查是不是真的另開對話、Approved by 是不是真人，它都判斷不了。它讓跳過步驟變得看得見，擋不住說謊。
- 它不會幫你啟動或連接 AI。提示要你自己貼，或讓你用的 AI 工具去讀檔。
- 比直接問一個 AI 慢。多數工作至少會走兩輪。
- 這些提示我們沒有拿不同的模型和 AI 產品逐一測過。
- 帳本是一個文字檔，給一個人或幾個人用。兩個人同一秒寫入的情況沒有處理。

## 這套做法從哪裡來

我們把流程寫成一篇文章，附一天的實際數字和出過的錯：[一句話進去，成品出來。拆開我們 AI 工作流程的五層](https://ultralab.tw/blog/ai-workflow-five-layers-2026)。

相關：[ultralab-skills](https://github.com/ppcvote/ultralab-skills)（讓 AI 檢查自己工作的規則）、[代理對代理的提示詞注入自查表](https://github.com/ppcvote/a2a-injection-checklist)。

## 測試

```
npm test
```

## 授權

MIT。[Ultra Lab](https://ultralab.tw) 製作。
