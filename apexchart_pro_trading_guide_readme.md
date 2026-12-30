# ApexChart Pro — Order Flow & Fake Breakout Guide

A practical, beginner-friendly reference manual for reading **ApexChart Pro** and confirming trade entries using live order flow data instead of lagging indicators alone.

---

## 1. Core Trading Philosophy (Never Forget)
* **RSI > 70 is NOT a sell signal.** RSI only measures recent closing prices—it cannot see if big buyers are still actively pushing price higher.
* **Effort vs. Result (Absorption):** Big aggressive buying or selling volume (`Delta`) that fails to move price means a large limit wall (whale/institution) is blocking it.
* **Confirmation First:** Never enter impulsively on a flashing badge or before the candle countdown timer (`MM:SS`) finishes.

---

## 2. Dashboard Features & How to Read Them

### A. Higher-Timeframe (HTF) Trend Strip (`15m | 1h | 4h`)
* **Location:** Top bar directly above the candlestick chart.
* **What it shows:** EMA 9 vs. EMA 21 trend direction (`UP ↑`, `DOWN ↓`, or `FLAT`).
* **How to use it:** Treat it like a traffic light.
  * **All `UP ↑`:** Favor long breakouts and pullbacks.
  * **All `DOWN ↓`:** Favor shorts; avoid counter-trend longs.
  * **Mixed HTF:** High chance of chop and fake breakouts—wait for strong confirmation at key levels.

### B. Previous Day High / Low (`PDH` / `PDL`)
* **Location:** Dashed red (`PDH`) and green (`PDL`) horizontal lines on the chart + pills in the top strip.
* **What it shows:** Yesterday's closed daily high and low—major liquidity zones where stop-losses sit.
* **Sweep Badges (`SWEEP PDH ↑` / `SWEEP PDL ↓`):** Light up when live price pokes past yesterday's range.
  * **Fakeout Trap:** If price pokes above `PDH`, triggers `BEAR ABSORB` (`ABS↓`), and slips back below `PDH`, it is a classic liquidity sweep (short bias), not a real breakout.

### C. Footprint Dock (`SELL | PRICE | BUY`) & `POC`
* **Location:** Docked right beside the candlestick chart.
* **What it shows:** An X-ray of the active candle, row by row, grouped by price step.
  * **Left (`SELL` / Red):** Market sell orders hitting the bid.
  * **Right (`BUY` / Green):** Market buy orders lifting the ask.
* **`POC` (Point of Control):** The cyan-outlined price row with the highest total volume inside the candle—your **line in the sand**.
  * **Above POC:** Buyers control the candle.
  * **Below POC:** Sellers control the candle.
* **3× Buy / Sell Imbalances:** Brightly highlighted cells where one side overwhelmed the opposite side diagonally by 3-to-1 or more.
* **3+ Stacked Imbalances:** When 3 or more consecutive rows print imbalances, the dock flashes **`3+ STACKED BUY IMB`** or **`3+ STACKED SELL IMB`**—signaling genuine momentum.

### D. Live CVD & Absorption (`ABS↑` / `ABS↓`)
* **Location:** Bottom panel beneath the chart.
* **What it shows:** Cumulative Volume Delta (`Session`, `Candle Δ`, `Buy`, `Sell`) and the live `BUYING / SELLING / FLAT` bias pill.
* **`BULL ABSORB` (`ABS↑`):** Heavy aggressive selling (`Delta` strongly negative), yet price stays tight or closes green. Sellers hit a buy wall.
* **`BEAR ABSORB` (`ABS↓`):** Heavy aggressive buying (`Delta` strongly positive), yet price fails to push higher. Buyers hit a sell wall (trapped buyers).

### E. `Closed Δ:` History Strip
* **Location:** Very bottom row below the CVD graph.
* **What it shows:** The final net delta (`Buy - Sell`) of each recently closed candle, highlighting any candle that closed with absorption (`ABS↑` / `ABS↓`).
* **How to read it in 3 seconds:**
  1. **Is delta growing or shrinking?** (e.g., `-120` → `-40` → `-9` → `+10` means sellers are exhausted).
  2. **Are there `ABS↑`/`ABS↓` clusters?** Back-to-back absorption near a swing high/low carries much more weight than one isolated pill.
  3. **Did the next candle confirm the flip?** Look for a green follow-through pill after `ABS↑` (or red after `ABS↓`).

### F. `CVD DIV` (Divergence Badge)
* **Location:** Next to the `BUYING / SELLING` pill in the CVD header.
* **`BEAR CVD DIV`:** Price makes a **higher high**, but CVD makes a **lower high** (exhausted breakout—do not chase long).
* **`BULL CVD DIV`:** Price makes a **lower low**, but CVD makes a **higher low** (selling exhaustion—stop shorting the bottom).

### G. Live Whale Tape (`Tape` tab)
* **Location:** Right sidebar → **`Tape`** tab (between `Watch` and `Trade`).
* **What it shows:** Real-time big market orders (`TIME | PRICE | VALUE`) for the active coin, filtered by **USDT value** (`All`, `$5k+`, `$20k+`, `$50k+`, `$100k+`).
* **How to use it with RSI:**
  * If `RSI > 70` and steady green `$20k–$100k+` prints keep hitting the Tape → buyers are still aggressive (do **not** short).
  * If green prints shrink/stop and big red sells take over → reversal confirmation is building.

---

## 3. Step-by-Step Entry Confirmation Checklist

Before clicking **LONG / BUY** or **SHORT / SELL** in the `Trade` tab:

1. **Check Direction (`HTF` & `PDH/PDL`)**
   * Are `15m / 1h / 4h` mostly aligned with your trade?
   * Is price reacting near `PDH` or `PDL`?
2. **Read the Story (`Closed Δ:` & `CVD DIV`)**
   * Do the last 3–5 closed candles show exhaustion (`ABS↑`/`ABS↓` or `CVD DIV`)?
3. **Wait for Candle Close (`MM:SS`) & Confirm `POC`**
   * Wait until the candle countdown finishes (or is under ~15 seconds).
   * **For a LONG (`ABS↑`):** Price must hold **above** the Footprint `POC` and CVD must flatten/curl up. Set Stop-Loss below the absorption candle low or `POC`.
   * **For a SHORT (`ABS↓`):** Price must slip **below** the Footprint `POC` and CVD must roll down. Set Stop-Loss above the absorption candle high or `POC`.
4. **Verify Live Orders (`Tape` tab)**
   * Check that `$20k+` whale prints on the Tape are actively pushing in your trade's direction.

---

## 4. Multi-Pane & Customization Tips
* **Multi-Pane Live Flow (`1×2` / `2×2` Quad):** Every visible chart pane runs its own background `aggTrade` stream and displays its live `Δ` and `ABS↑/ABS↓` in its top-left corner badge. Click any pane to instantly swap the Footprint dock, CVD graph, and Whale Tape.
* **Master Toggles (`Tools` tab):** Turn `HTF Trend Strip`, `PDH/PDL`, `Absorption`, `3+ Stacked Imbalances`, `CVD Divergence`, and `Live Whale Tape` ON/OFF individually. Settings are automatically saved.
* **Built-in Cheat Sheet (`Guide` tab):** Keep the `Guide` tab handy inside the sidebar for a quick 2-line refresher while trading.
* **Run Command:** From `H:\crypto_terminal\apexchart-pro` in Git Bash, run `npm start`.