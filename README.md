# ApexChart Pro

A lightweight Electron-based cryptocurrency trading & order-flow terminal built on `klinecharts`, wired to live **Binance USDⓈ-M Futures** and **Binance Spot (Vision)** feeds.

## Features

- **Dual Live Data Feeds**
  - **Binance Futures (USD-M Live):** `fapi.binance.com` & `wss://fstream.binance.com/market/ws/`
  - **Binance Spot (Vision Live):** Public mirror endpoints when Futures endpoints are restricted
- **3 Workspace Tabs**
  - **Scanner (`Ctrl+1`):** Full-screen `1×2` or `2×2` multi-chart grid with double-click zoom into Execution
  - **Execution (`Ctrl+2`):** Single chart + docked Footprint + Live CVD + Whale Tape + Order Entry
  - **Journal (`Ctrl+3`):** Full-screen `Positions`, `Open Orders`, `Order History`, and `Position History` with live Win Rate, Net PnL, Profit Factor, and Avg Win/Loss
- **Order-Flow Suite**
  - Live **CVD** (Cumulative Volume Delta) & closed-candle delta strip
  - **Footprint** with live POC, 3× buy/sell imbalances, and 3+ stacked imbalance badges
  - **Absorption** (`ABS↑` / `ABS↓`) and **CVD Divergence** detectors
  - **Live Whale Tape** filtered by USDT order size (`$5k+` to `$100k+`)
- **Charting & Liquidity Tools**
  - HTF Trend Strip (`15m` / `1h` / `4h` EMA 9/21)
  - Previous Day High/Low (`PDH` / `PDL`) & auto-drawn Swing Liquidity Lines (`BSL` / `SSL`)
  - Custom **Long (`L`)** and **Short (`S`)** Risk-Reward position boxes with live `R:R` ratio
  - On-chart live **Entry**, **TP**, **SL**, and **Limit Order** lines
- **Binance-Style Paper Trading**
  - Isolated Margin, `1×–50×` leverage slider, `Market` / `Limit` orders, `25%–100%` margin buttons, live `Est. Liq. Price`, `TP/SL` PnL preview, simulated fees, `50%` partial close, and quick balance presets (`$60`, `$100`, `$1,000`, `$10,000`)

## Download & Run (Windows `.exe`)

1. Download the latest `ApexChart Pro Setup.exe` or portable `.exe` from the **Releases** page.
2. Run the file. If **Windows SmartScreen** shows *"Windows protected your PC"*, click **More info → Run anyway** (the app is unsigned).
3. *(Optional for restricted regions)* Connect **Cloudflare WARP / One** before switching the top-left dropdown to **Binance Futures (USD-M Live)**.

## Run from Source

```bash
git clone [https://github.com/syedfaizan52/apexchart-pro.git](https://github.com/syedfaizan52/apexchart-pro.git)
cd apexchart-pro
npm install
npm start

Build Windows Executable


npm run build:win

Output binaries are generated inside dist/.


Keyboard Shortcuts

Shortcut           Action

Ctrl+1             Scanner Mode (Multi-Chart Grid)
Ctrl+2             Execution Mode (Chart + Order Flow + Trade)
Ctrl+3             Journal Mode (Full-Screen Positions & History)
Double-clickchart  Jump from Scanner to Execution for that coin
