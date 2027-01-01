(() => {
  const DEFAULT_SYMBOLS = ['BTCUSDT', 'SOLUSDT', 'DOGEUSDT', 'LINKUSDT'];
  const DEFAULT_WATCHLIST = [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT',
    'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT',
    'LINKUSDT', 'SUIUSDT', 'DOTUSDT', 'NEARUSDT'
  ];

  const TF_MS = {
    '1m': 60 * 1000,
    '5m': 5 * 60 * 1000,
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '4h': 4 * 60 * 60 * 1000,
    '1d': 24 * 60 * 60 * 1000
  };

  function createEmptyFlow(symbol) {
    return {
      ws: null,
      reconnectTimer: null,
      online: false,
      symbol,
      candleTs: 0,
      cvd: 0,
      candleDelta: 0,
      buyVol: 0,
      sellVol: 0,
      cvdSeries: [0],
      history: [],
      buckets: {},
      tape: [],
      lastPocPrice: null,
      lastAbsorbAlertTs: 0,
      lastCvdDiv: null
    };
  }

  const state = {
    mode: 'execution', // 'scanner' | 'execution' | 'journal'
    activePane: 0,
    layout: 4,
    market: 'spot',
    tickMode: 'auto',
    tapeMinUsd: 20000,
    renderScheduled: false,
    htfDirections: { '15m': 'flat', '1h': 'flat', '4h': 'flat' },
    toggles: {
      coach: true,
      htf: true,
      pdh: true,
      liq: true,
      volProfile: true,
      tradeLines: true,
      absorb: true,
      stacked: true,
      cvdDiv: true,
      tape: true
    },
    trade: {
      leverage: 10,
      orderType: 'market',
      takerFee: 0.0005,
      makerFee: 0.0002
    },
    panes: DEFAULT_SYMBOLS.map((sym, i) => ({
      id: i,
      symbol: sym,
      interval: '15m',
      chart: null,
      ws: null,
      reconnectTimer: null,
      onBar: null,
      bars: [],
      lastPrice: 0,
      lastRsi: null,
      lastDivStamp: 0,
      pdh: null,
      pdl: null,
      sPoc: null,
      pdhOverlayId: null,
      pdlOverlayId: null,
      vpOverlayId: null,
      liqOverlayIds: [],
      tradeOverlayIds: [],
      flow: createEmptyFlow(sym)
    })),
    watchlist: [...DEFAULT_WATCHLIST],
    watchlistData: {},
    watchlistTimer: null,
    htfTimer: null,
    balance: 1000,
    positions: [],
    openOrders: [],
    orderHistory: [],
    history: [],
    alerts: [],
    telegram: { botToken: '', chatId: '' },
    replay: { active: false, playing: false, timer: null, fullBars: [], index: 0, paneId: 0 }
  };

  // --- Workspace Mode Switcher ---
  function setWorkspaceMode(mode) {
    state.mode = mode;
    document.body.className = `mode-${mode}`;
    document.querySelectorAll('.ws-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));

    if (mode === 'scanner') {
      document.getElementById('chartsGrid').className = `charts-grid layout-${state.layout}`;
      state.panes.forEach((pane) => {
        if (pane.id < state.layout) {
          if (!pane.chart) initChart(pane);
          if (pane.bars.length === 0) loadPaneData(pane);
          else if (!pane.flow.ws) connectPaneAggTrade(pane);
        }
      });
    } else if (mode === 'execution') {
      const pane = state.panes[state.activePane];
      if (!pane.chart) initChart(pane);
      if (pane.bars.length === 0) loadPaneData(pane);
      renderActiveOrderFlow();
      updateTradePreview();
      updateSignalCoach();
    } else if (mode === 'journal') {
      renderDock();
    }

    setTimeout(() => state.panes.forEach((p) => p.chart && p.chart.resize()), 60);
  }

  // --- Real USD-M Futures vs Spot (Vision) Endpoints ---
  function getRestBase(market = state.market) {
    return market === 'futures'
      ? 'https://fapi.binance.com/fapi/v1'
      : 'https://data-api.binance.vision/api/v3';
  }
  function getWsUrl(symbol, interval, market = state.market) {
    const s = symbol.toLowerCase();
    return market === 'futures'
      ? `wss://fstream.binance.com/market/ws/${s}@kline_${interval}`
      : `wss://data-stream.binance.vision:443/ws/${s}@kline_${interval}`;
  }
  function getAggTradeWsUrl(symbol, market = state.market) {
    const s = symbol.toLowerCase();
    return market === 'futures'
      ? `wss://fstream.binance.com/market/ws/${s}@aggTrade`
      : `wss://data-stream.binance.vision:443/ws/${s}@aggTrade`;
  }

  // --- Helpers & Dynamic Price Precision ---
  function getPricePrecision(price) {
    if (price >= 100) return 2;
    if (price >= 1) return 3;
    return 4;
  }
  function formatVol(v) {
    if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(2)}K`;
    if (Math.abs(v) >= 10) return v.toFixed(1);
    return v.toFixed(3);
  }
  function formatUsd(v) {
    if (v >= 1000000) return `$${(v / 1000000).toFixed(2)}M`;
    if (v >= 1000) return `$${(v / 1000).toFixed(1)}K`;
    return `$${v.toFixed(0)}`;
  }
  function formatPrice(val) {
    if (val === undefined || val === null || isNaN(val)) return '--';
    if (val >= 1000) return val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (val >= 1) return val.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 4 });
    return val.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 6 });
  }
  function formatShortTime(ts) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function formatTapeTime(ts) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  }
  function formatCountdown(msLeft) {
    if (msLeft <= 0) return '00:00';
    const totalSec = Math.floor(msLeft / 1000);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  // --- Custom Long / Short Position (Risk-Reward) Overlays ---
  function registerPositionOverlays() {
    if (!window.klinecharts || !klinecharts.registerOverlay) return;

    function buildPositionTemplate(name, isLong) {
      return {
        name,
        totalStep: 4,
        needDefaultPointFigure: true,
        needDefaultXAxisFigure: true,
        needDefaultYAxisFigure: true,
        createPointFigures: ({ coordinates, overlay }) => {
          if (coordinates.length < 2) return [];
          const p0 = coordinates[0], p1 = coordinates[1], p2 = coordinates[2];
          const pts = overlay.points || [];
          const entryVal = pts[0]?.value, slVal = pts[1]?.value, tpVal = pts[2]?.value;
          const xLeft = p0.x;
          const xRight = p2 ? Math.max(p0.x + 80, p2.x) : Math.max(p0.x + 120, p1.x + 80);
          const width = xRight - xLeft;
          const figures = [
            { type: 'rect', attrs: { x: xLeft, y: Math.min(p0.y, p1.y), width, height: Math.max(2, Math.abs(p1.y - p0.y)) }, styles: { style: 'fill', color: 'rgba(255, 23, 68, 0.22)' } }
          ];
          if (p2) figures.push({ type: 'rect', attrs: { x: xLeft, y: Math.min(p0.y, p2.y), width, height: Math.max(2, Math.abs(p2.y - p0.y)) }, styles: { style: 'fill', color: 'rgba(0, 230, 118, 0.22)' } });
          figures.push({ type: 'line', attrs: { coordinates: [{ x: xLeft, y: p0.y }, { x: xRight, y: p0.y }] }, styles: { color: '#00e5ff', size: 1, style: 'solid' } });
          if (entryVal && slVal) {
            const slPct = (Math.abs(entryVal - slVal) / entryVal) * 100;
            figures.push({ type: 'text', attrs: { x: xLeft + 6, y: p1.y + (isLong ? -6 : 14), text: `SL: ${formatPrice(slVal)} (-${slPct.toFixed(2)}%)` }, styles: { color: '#ff5252', size: 11, weight: 'bold' } });
          }
          if (entryVal && slVal && tpVal && p2) {
            const risk = Math.abs(entryVal - slVal), reward = Math.abs(tpVal - entryVal);
            const rr = risk > 0 ? (reward / risk).toFixed(2) : '∞';
            const tpPct = (reward / entryVal) * 100;
            figures.push({ type: 'text', attrs: { x: xLeft + 6, y: p2.y + (isLong ? 14 : -6), text: `TP: ${formatPrice(tpVal)} (+${tpPct.toFixed(2)}%) | R:R 1:${rr}` }, styles: { color: '#00e676', size: 11, weight: 'bold' } });
          }
          return figures;
        }
      };
    }

    klinecharts.registerOverlay(buildPositionTemplate('longPosition', true));
    klinecharts.registerOverlay(buildPositionTemplate('shortPosition', false));
  }

  // --- Custom Session Volume Profile Overlay (HVN / LVN + Session POC) ---
  function registerVolumeProfileOverlay() {
    if (!window.klinecharts || !klinecharts.registerOverlay) return;

    klinecharts.registerOverlay({
      name: 'sessionVolumeProfile',
      totalStep: 2,
      lock: true,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ bounding, yAxis, overlay }) => {
        const data = overlay.extendData;
        if (!data || !Array.isArray(data.bins) || data.bins.length === 0 || !yAxis) return [];

        const figures = [];
        const maxBarWidth = Math.min(110, bounding.width * 0.16);
        const rightEdge = bounding.width;

        data.bins.forEach((bin) => {
          const yTop = yAxis.convertToPixel(bin.high);
          const yBot = yAxis.convertToPixel(bin.low);
          const height = Math.max(2, Math.abs(yBot - yTop) - 1);
          const y = Math.min(yTop, yBot);
          const width = Math.max(2, (bin.vol / data.maxVol) * maxBarWidth);

          figures.push({
            type: 'rect',
            ignoreEvent: true,
            attrs: { x: rightEdge - width, y, width, height },
            styles: {
              style: 'fill',
              color: bin.isPoc
                ? 'rgba(0, 229, 255, 0.55)'
                : (bin.vol / data.maxVol >= 0.6
                    ? 'rgba(148, 163, 184, 0.34)'
                    : 'rgba(148, 163, 184, 0.14)')
            }
          });
        });

        if (data.pocPrice) {
          const yPoc = yAxis.convertToPixel(data.pocPrice);
          figures.push({
            type: 'text',
            ignoreEvent: true,
            attrs: { x: rightEdge - maxBarWidth - 4, y: yPoc + 4, text: `sPOC ${formatPrice(data.pocPrice)}`, align: 'right' },
            styles: { color: '#00e5ff', size: 10, weight: 'bold' }
          });
        }
        return figures;
      }
    });
  }

  function drawVolumeProfile(pane) {
    if (!pane.chart) return;
    if (pane.vpOverlayId) {
      try { pane.chart.removeOverlay({ id: pane.vpOverlayId }); } catch (_) {}
      pane.vpOverlayId = null;
    }
    if (!pane.bars || pane.bars.length < 20) { pane.sPoc = null; return; }

    const slice = pane.bars.slice(-200);
    const minP = Math.min(...slice.map((b) => b.low));
    const maxP = Math.max(...slice.map((b) => b.high));
    if (maxP <= minP) { pane.sPoc = null; return; }

    const rows = 24;
    const step = (maxP - minP) / rows;
    const bins = Array.from({ length: rows }, (_, i) => ({
      low: minP + i * step,
      high: minP + (i + 1) * step,
      vol: 0,
      isPoc: false
    }));

    slice.forEach((b) => {
      const typical = (b.high + b.low + b.close) / 3;
      const idx = Math.min(rows - 1, Math.max(0, Math.floor((typical - minP) / step)));
      bins[idx].vol += b.volume || 0;
    });

    let maxVol = 0.0001;
    let pocIdx = 0;
    bins.forEach((bin, i) => {
      if (bin.vol > maxVol) { maxVol = bin.vol; pocIdx = i; }
    });
    bins[pocIdx].isPoc = true;
    const pocPrice = (bins[pocIdx].low + bins[pocIdx].high) / 2;
    pane.sPoc = pocPrice;

    if (!state.toggles.volProfile) return;

    const lastBar = slice[slice.length - 1];
    pane.vpOverlayId = pane.chart.createOverlay({
      name: 'sessionVolumeProfile',
      id: `vp-${pane.id}`,
      lock: true,
      points: [{ timestamp: lastBar.timestamp, value: pocPrice }],
      extendData: { bins, maxVol, pocPrice }
    });
  }

  // --- Absorption & CVD Divergence Detectors ---
  function detectAbsorption(bar, delta, buyVol, sellVol) {
    if (!state.toggles.absorb || !bar) return null;
    const totalVol = buyVol + sellVol;
    if (totalVol <= 0) return null;
    const range = Math.max(bar.high - bar.low, 0.0000001);
    const bodyRatio = Math.abs(bar.close - bar.open) / range;
    const deltaRatio = delta / totalVol;
    if (deltaRatio <= -0.30 && (bodyRatio <= 0.45 || bar.close >= bar.open)) return 'bull';
    if (deltaRatio >= 0.30 && (bodyRatio <= 0.45 || bar.close <= bar.open)) return 'bear';
    return null;
  }

  function detectCvdDivergence(pane) {
    if (!state.toggles.cvdDiv || pane.bars.length < 22) return null;
    const recent = pane.bars.slice(-20);
    let cum = 0;
    const cvdArr = recent.map((b) => { cum += (b.delta || 0); return cum; });
    const half = 10;
    const priceHighA = Math.max(...recent.slice(0, half).map((b) => b.high));
    const priceHighB = Math.max(...recent.slice(half).map((b) => b.high));
    const cvdHighA = Math.max(...cvdArr.slice(0, half));
    const cvdHighB = Math.max(...cvdArr.slice(half));
    if (priceHighB > priceHighA && cvdHighB < cvdHighA) return 'bear';

    const priceLowA = Math.min(...recent.slice(0, half).map((b) => b.low));
    const priceLowB = Math.min(...recent.slice(half).map((b) => b.low));
    const cvdLowA = Math.min(...cvdArr.slice(0, half));
    const cvdLowB = Math.min(...cvdArr.slice(half));
    if (priceLowB < priceLowA && cvdLowB > cvdLowA) return 'bull';
    return null;
  }

  // --- Live Signal Coach / Confluence Engine ---
  function setCoachPill(id, label, cls) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = label;
    el.className = `c-pill ${cls || ''}`;
  }

  function updateSignalCoach() {
    const strip = document.getElementById('coachStrip');
    if (!strip) return;
    strip.classList.toggle('hidden', !state.toggles.coach);
    if (!state.toggles.coach || state.mode !== 'execution') return;

    const pane = state.panes[state.activePane];
    const badgeEl = document.getElementById('coachBadge');
    const scoreEl = document.getElementById('coachScore');
    const actionEl = document.getElementById('coachAction');

    if (!pane || !pane.bars || pane.bars.length < 25 || !pane.lastPrice) {
      badgeEl.textContent = 'ANALYZING';
      badgeEl.className = 'coach-badge neutral';
      scoreEl.textContent = '0 / 100';
      actionEl.textContent = 'Waiting for enough live candles...';
      return;
    }

    const price = pane.lastPrice;
    const f = pane.flow;
    const latestBar = pane.bars[pane.bars.length - 1];
    let score = 0;

    // 1. HTF Alignment (-25 to +25)
    const dirs = Object.values(state.htfDirections);
    const upCount = dirs.filter((d) => d === 'up').length;
    const dnCount = dirs.filter((d) => d === 'down').length;
    let htfCls = '';
    if (upCount === 3) { score += 25; htfCls = 'bull'; setCoachPill('cp-htf', 'HTF↑', 'bull'); }
    else if (dnCount === 3) { score -= 25; htfCls = 'bear'; setCoachPill('cp-htf', 'HTF↓', 'bear'); }
    else if (upCount > dnCount) { score += 10; setCoachPill('cp-htf', 'HTF~↑', 'bull'); }
    else if (dnCount > upCount) { score -= 10; setCoachPill('cp-htf', 'HTF~↓', 'bear'); }
    else { setCoachPill('cp-htf', 'HTF–', ''); }

    // 2. Price vs PDH / PDL (-15 to +15)
    if (pane.pdh && pane.pdl) {
      if (price > pane.pdh) { score += 15; setCoachPill('cp-pdh', '>PDH', 'bull'); }
      else if (price < pane.pdl) { score -= 15; setCoachPill('cp-pdh', '<PDL', 'bear'); }
      else { setCoachPill('cp-pdh', 'IN-RNG', ''); }
    } else {
      setCoachPill('cp-pdh', 'PDH–', '');
    }

    // 3. Price vs Footprint POC & Session POC (-20 to +20)
    const poc = f.lastPocPrice;
    const sPoc = pane.sPoc;
    let pocPts = 0;
    if (poc) pocPts += price >= poc ? 10 : -10;
    if (sPoc) pocPts += price >= sPoc ? 10 : -10;
    score += pocPts;
    if (pocPts >= 10) setCoachPill('cp-poc', 'POC↑', 'bull');
    else if (pocPts <= -10) setCoachPill('cp-poc', 'POC↓', 'bear');
    else setCoachPill('cp-poc', 'POC–', '');

    // 4. Live CVD / Delta Slope (-20 to +20)
    const totalBarVol = f.buyVol + f.sellVol;
    const deltaRatio = totalBarVol > 0 ? f.candleDelta / totalBarVol : 0;
    const cvdRising = f.cvdSeries.length >= 6 && f.cvdSeries[f.cvdSeries.length - 1] > f.cvdSeries[f.cvdSeries.length - 6];
    const cvdFalling = f.cvdSeries.length >= 6 && f.cvdSeries[f.cvdSeries.length - 1] < f.cvdSeries[f.cvdSeries.length - 6];
    if (deltaRatio > 0.08 && cvdRising) { score += 20; setCoachPill('cp-cvd', 'CVD↑', 'bull'); }
    else if (deltaRatio < -0.08 && cvdFalling) { score -= 20; setCoachPill('cp-cvd', 'CVD↓', 'bear'); }
    else if (deltaRatio > 0.08) { score += 10; setCoachPill('cp-cvd', 'Δ+', 'bull'); }
    else if (deltaRatio < -0.08) { score -= 10; setCoachPill('cp-cvd', 'Δ-', 'bear'); }
    else { setCoachPill('cp-cvd', 'CVD–', ''); }

    // 5. Whale Tape Scoring (last 2 minutes, -15 to +15)
    const now = Date.now();
    const recentTape = f.tape.filter((t) => now - t.ts <= 120000);
    let tapeBuyUsd = 0, tapeSellUsd = 0;
    recentTape.forEach((t) => { if (t.isSell) tapeSellUsd += t.usd; else tapeBuyUsd += t.usd; });
    const tapeTotalUsd = tapeBuyUsd + tapeSellUsd;
    let tapeTrap = false;
    let tapeNote = '';
    if (tapeTotalUsd > 0) {
      const buyShare = tapeBuyUsd / tapeTotalUsd;
      const barMove = latestBar.close - latestBar.open;
      if (buyShare >= 0.65) {
        if (barMove <= 0 && totalBarVol > 0) {
          tapeTrap = true;
          tapeNote = `Whale buys (${formatUsd(tapeBuyUsd)}) absorbed — trap risk`;
          setCoachPill('cp-tape', 'TAPE TRAP', 'warn');
        } else {
          score += 15;
          tapeNote = `Whales buying ${formatUsd(tapeBuyUsd)} vs ${formatUsd(tapeSellUsd)}`;
          setCoachPill('cp-tape', 'TAPE↑', 'bull');
        }
      } else if (buyShare <= 0.35) {
        if (barMove >= 0 && totalBarVol > 0) {
          tapeTrap = true;
          tapeNote = `Whale sells (${formatUsd(tapeSellUsd)}) absorbed — bounce risk`;
          setCoachPill('cp-tape', 'TAPE TRAP', 'warn');
        } else {
          score -= 15;
          tapeNote = `Whales selling ${formatUsd(tapeSellUsd)} vs ${formatUsd(tapeBuyUsd)}`;
          setCoachPill('cp-tape', 'TAPE↓', 'bear');
        }
      } else {
        setCoachPill('cp-tape', 'TAPE~', '');
      }
    } else {
      setCoachPill('cp-tape', 'TAPE–', '');
    }

    // 6. Absorption & CVD Divergence (-20 to +20)
    const abs = detectAbsorption(latestBar, f.candleDelta, f.buyVol, f.sellVol);
    const cvdDiv = detectCvdDivergence(pane);
    let trapReason = '';
    if (abs === 'bear' || cvdDiv === 'bear') {
      score -= 20;
      trapReason = abs === 'bear' ? `Buyers trapped (ABS↓) near ${formatPrice(latestBar.high)}` : 'Bearish CVD Divergence';
    } else if (abs === 'bull' || cvdDiv === 'bull') {
      score += 20;
      trapReason = abs === 'bull' ? `Sellers trapped (ABS↑) near ${formatPrice(latestBar.low)}` : 'Bullish CVD Divergence';
    }

    // 7. Sideways / Chop Detector (last 20 candles)
    const last20 = pane.bars.slice(-20);
    const hi20 = Math.max(...last20.map((b) => b.high));
    const lo20 = Math.min(...last20.map((b) => b.low));
    const rangePct = ((hi20 - lo20) / price) * 100;
    const closes = pane.bars.slice(-50).map((b) => b.close);
    const ema9 = calcEma(closes, 9);
    const ema21 = calcEma(closes, 21);
    const emaGapPct = (ema9 && ema21) ? (Math.abs(ema9 - ema21) / ema21) * 100 : 1;

    let pocCrosses = 0;
    if (sPoc) {
      for (let i = 1; i < last20.length; i++) {
        const prevAbove = last20[i - 1].close >= sPoc;
        const currAbove = last20[i].close >= sPoc;
        if (prevAbove !== currAbove) pocCrosses++;
      }
    }
    const isChop = ((rangePct < 0.60 ? 1 : 0) + (emaGapPct < 0.08 ? 1 : 0) + (pocCrosses >= 4 ? 1 : 0)) >= 2;
    setCoachPill('cp-rng', isChop ? `CHOP ${rangePct.toFixed(2)}%` : `RNG ${rangePct.toFixed(2)}%`, isChop ? 'warn' : '');

    // Clamp score to -100..+100
    score = Math.max(-100, Math.min(100, Math.round(score)));
    scoreEl.textContent = `${score > 0 ? '+' : ''}${score} / 100`;

    // Final Verdict & Pullback Entry Suggestion
    if (isChop) {
      badgeEl.textContent = 'NO TRADE · CHOP';
      badgeEl.className = 'coach-badge chop';
      actionEl.innerHTML = `Sideways range (<strong>${rangePct.toFixed(2)}%</strong>) around sPOC ${sPoc ? formatPrice(sPoc) : '--'} — wait for breakout + retest.`;
    } else if (tapeTrap || (abs === 'bear' && htfCls === 'bull') || (abs === 'bull' && htfCls === 'bear')) {
      badgeEl.textContent = 'WAIT · TRAP';
      badgeEl.className = 'coach-badge trap';
      const why = trapReason || tapeNote || 'Conflicting order flow';
      const pullback = (abs === 'bear' && pane.pdh) ? ` Watch pullback near <strong>${formatPrice(pane.pdh)}</strong>.` : (poc ? ` Watch POC <strong>${formatPrice(poc)}</strong>.` : '');
      actionEl.innerHTML = `${why}.${pullback}`;
    } else if (score >= 40) {
      badgeEl.textContent = 'WATCH LONG';
      badgeEl.className = 'coach-badge long';
      const target = [pane.pdh, sPoc, poc].filter((v) => v && v <= price * 1.002).sort((a, b) => b - a)[0] || poc || price;
      actionEl.innerHTML = `Retest entry: <strong>${formatPrice(target)}</strong> · ${tapeNote || trapReason || 'Bullish confluence aligned'}`;
    } else if (score <= -40) {
      badgeEl.textContent = 'WATCH SHORT';
      badgeEl.className = 'coach-badge short';
      const target = [pane.pdl, sPoc, poc].filter((v) => v && v >= price * 0.998).sort((a, b) => a - b)[0] || poc || price;
      actionEl.innerHTML = `Retest entry: <strong>${formatPrice(target)}</strong> · ${tapeNote || trapReason || 'Bearish confluence aligned'}`;
    } else {
      badgeEl.textContent = 'WAIT · MIXED';
      badgeEl.className = 'coach-badge neutral';
      actionEl.innerHTML = `${trapReason || tapeNote || 'No strong edge yet'} — wait for price to reclaim/lose <strong>${sPoc ? formatPrice(sPoc) : (poc ? formatPrice(poc) : formatPrice(price))}</strong>.`;
    }
  }

  // --- Per-Pane Badges & Timers ---
  function updateCountdownTimer() {
    const activePane = state.panes[state.activePane];
    const now = Date.now();
    const activeRemain = formatCountdown((TF_MS[activePane.interval] || TF_MS['15m']) - (now % (TF_MS[activePane.interval] || TF_MS['15m'])));
    const timerEl = document.getElementById('candleTimer');
    if (timerEl) timerEl.textContent = activeRemain;

    state.panes.forEach((pane) => {
      if (pane.id >= state.layout) return;
      const pTfMs = TF_MS[pane.interval] || TF_MS['15m'];
      const rem = formatCountdown(pTfMs - (now % pTfMs));
      const axisEl = document.getElementById(`axisTimer-${pane.id}`);
      if (axisEl) axisEl.textContent = rem;

      const badgeEl = document.getElementById(`badge-${pane.id}`);
      if (badgeEl) {
        const f = pane.flow;
        const deltaStr = `${f.candleDelta >= 0 ? '+' : ''}${formatVol(f.candleDelta)}`;
        const latestBar = pane.bars[pane.bars.length - 1];
        const abs = detectAbsorption(latestBar, f.candleDelta, f.buyVol, f.sellVol);
        const absTag = abs === 'bull' ? ' · ABS↑' : (abs === 'bear' ? ' · ABS↓' : '');
        const mktTag = state.market === 'futures' ? 'PERP' : 'SPOT';
        badgeEl.textContent = `${pane.symbol} ${mktTag} · ${pane.interval} · ${rem} · Δ ${deltaStr}${absTag}`;
      }
    });
    updateSignalCoach();
  }

  // --- PDH/PDL, BSL/SSL Liquidity Lines, Volume Profile & Trade Lines ---
  function clearKeyLevelOverlays(pane) {
    if (!pane.chart) return;
    if (pane.pdhOverlayId) { try { pane.chart.removeOverlay({ id: pane.pdhOverlayId }); } catch (_) {} pane.pdhOverlayId = null; }
    if (pane.pdlOverlayId) { try { pane.chart.removeOverlay({ id: pane.pdlOverlayId }); } catch (_) {} pane.pdlOverlayId = null; }
    if (Array.isArray(pane.liqOverlayIds)) {
      pane.liqOverlayIds.forEach((id) => { try { pane.chart.removeOverlay({ id }); } catch (_) {} });
      pane.liqOverlayIds = [];
    }
  }

  function clearTradeLines(pane) {
    if (!pane.chart || !Array.isArray(pane.tradeOverlayIds)) return;
    pane.tradeOverlayIds.forEach((id) => { try { pane.chart.removeOverlay({ id }); } catch (_) {} });
    pane.tradeOverlayIds = [];
  }

  function drawTradeLines(pane) {
    if (!pane.chart || !pane.bars || pane.bars.length === 0) return;
    clearTradeLines(pane);
    if (!state.toggles.tradeLines) return;
    const ts = pane.bars[pane.bars.length - 1].timestamp;

    state.positions.filter((p) => p.symbol === pane.symbol).forEach((p, idx) => {
      const entryId = `pos-entry-${pane.id}-${idx}`;
      pane.chart.createOverlay({
        name: 'horizontalStraightLine', id: entryId, lock: true,
        points: [{ timestamp: ts, value: p.entry }],
        styles: { line: { color: p.side === 'LONG' ? '#00e676' : '#ff5252', size: 1.5, style: 'solid' } }
      });
      pane.tradeOverlayIds.push(entryId);
      if (p.tp) {
        const tpId = `pos-tp-${pane.id}-${idx}`;
        pane.chart.createOverlay({ name: 'horizontalStraightLine', id: tpId, lock: true, points: [{ timestamp: ts, value: p.tp }], styles: { line: { color: '#00e676', size: 1, style: 'dashed', dashedValue: [4, 4] } } });
        pane.tradeOverlayIds.push(tpId);
      }
      if (p.sl) {
        const slId = `pos-sl-${pane.id}-${idx}`;
        pane.chart.createOverlay({ name: 'horizontalStraightLine', id: slId, lock: true, points: [{ timestamp: ts, value: p.sl }], styles: { line: { color: '#ff5252', size: 1, style: 'dashed', dashedValue: [4, 4] } } });
        pane.tradeOverlayIds.push(slId);
      }
    });

    state.openOrders.filter((o) => o.symbol === pane.symbol).forEach((o, idx) => {
      const limId = `ord-lim-${pane.id}-${idx}`;
      pane.chart.createOverlay({ name: 'horizontalStraightLine', id: limId, lock: true, points: [{ timestamp: ts, value: o.limitPrice }], styles: { line: { color: '#facc15', size: 1, style: 'dashed', dashedValue: [5, 3] } } });
      pane.tradeOverlayIds.push(limId);
    });
  }

  function refreshAllTradeLines() {
    state.panes.forEach((p) => { if (p.id < state.layout && p.chart) drawTradeLines(p); });
  }

  function drawLiquidityLines(pane) {
    if (!pane.chart || !state.toggles.liq || pane.bars.length < 30) return;
    const lookback = pane.bars.slice(-100);
    const swingHighs = [], swingLows = [];
    for (let i = 4; i < lookback.length - 4; i++) {
      const b = lookback[i];
      let isHigh = true, isLow = true;
      for (let j = i - 4; j <= i + 4; j++) {
        if (j === i) continue;
        if (lookback[j].high >= b.high) isHigh = false;
        if (lookback[j].low <= b.low) isLow = false;
      }
      if (isHigh) swingHighs.push({ ts: b.timestamp, price: b.high });
      if (isLow) swingLows.push({ ts: b.timestamp, price: b.low });
    }
    swingHighs.slice(-2).forEach((h, idx) => {
      const id = `bsl-${pane.id}-${idx}`;
      pane.chart.createOverlay({ name: 'horizontalStraightLine', id, lock: true, points: [{ timestamp: h.ts, value: h.price }], styles: { line: { color: '#f59e0b', size: 1, style: 'dashed', dashedValue: [3, 3] } } });
      pane.liqOverlayIds.push(id);
    });
    swingLows.slice(-2).forEach((l, idx) => {
      const id = `ssl-${pane.id}-${idx}`;
      pane.chart.createOverlay({ name: 'horizontalStraightLine', id, lock: true, points: [{ timestamp: l.ts, value: l.price }], styles: { line: { color: '#38bdf8', size: 1, style: 'dashed', dashedValue: [3, 3] } } });
      pane.liqOverlayIds.push(id);
    });
  }

  function drawKeyLevelOverlays(pane) {
    if (!pane.chart || !pane.bars || pane.bars.length === 0) return;
    clearKeyLevelOverlays(pane);
    const ts = pane.bars[pane.bars.length - 1].timestamp;
    if (state.toggles.pdh) {
      if (pane.pdh !== null) {
        pane.pdhOverlayId = pane.chart.createOverlay({ name: 'horizontalStraightLine', id: `pdh-${pane.id}`, lock: true, points: [{ timestamp: ts, value: pane.pdh }], styles: { line: { color: '#ff5252', size: 1, style: 'dashed', dashedValue: [6, 4] } } });
      }
      if (pane.pdl !== null) {
        pane.pdlOverlayId = pane.chart.createOverlay({ name: 'horizontalStraightLine', id: `pdl-${pane.id}`, lock: true, points: [{ timestamp: ts, value: pane.pdl }], styles: { line: { color: '#00e676', size: 1, style: 'dashed', dashedValue: [6, 4] } } });
      }
    }
    drawLiquidityLines(pane);
    drawTradeLines(pane);
    drawVolumeProfile(pane);
  }

  function updateSweepBadge(pane) {
    if (pane.id !== state.activePane) return;
    const pdhEl = document.getElementById('pdhPill'), pdlEl = document.getElementById('pdlPill'), sweepEl = document.getElementById('sweepBadge'), sepEl = document.getElementById('pdhSep');
    if (sepEl) sepEl.style.display = state.toggles.pdh ? 'inline' : 'none';
    if (pdhEl) { pdhEl.classList.toggle('hidden', !state.toggles.pdh); pdhEl.textContent = pane.pdh ? `PDH: ${formatPrice(pane.pdh)}` : 'PDH: --'; }
    if (pdlEl) { pdlEl.classList.toggle('hidden', !state.toggles.pdh); pdlEl.textContent = pane.pdl ? `PDL: ${formatPrice(pane.pdl)}` : 'PDL: --'; }
    if (sweepEl) {
      if (state.toggles.pdh && pane.lastPrice && pane.pdh && pane.pdl) {
        if (pane.lastPrice >= pane.pdh) { sweepEl.textContent = 'SWEEP PDH ↑'; sweepEl.className = 'sweep-pill pdh'; }
        else if (pane.lastPrice <= pane.pdl) { sweepEl.textContent = 'SWEEP PDL ↓'; sweepEl.className = 'sweep-pill pdl'; }
        else sweepEl.className = 'sweep-pill hidden';
      } else sweepEl.className = 'sweep-pill hidden';
    }
  }

  async function fetchPreviousDayLevels(pane) {
    try {
      const res = await fetch(`${getRestBase()}/klines?symbol=${pane.symbol}&interval=1d&limit=2`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      if (raw.length >= 2) { pane.pdh = Number(raw[0][2]); pane.pdl = Number(raw[0][3]); drawKeyLevelOverlays(pane); updateSweepBadge(pane); updateSignalCoach(); }
    } catch (err) { console.error(`PDH/PDL failed for ${pane.symbol}:`, err); }
  }

  // --- HTF Trend Strip ---
  function calcEma(closes, period) {
    if (closes.length < period) return null;
    const k = 2 / (period + 1);
    let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < closes.length; i++) ema = closes[i] * k + ema * (1 - k);
    return ema;
  }

  async function refreshHtfTrends(symbol) {
    const strip = document.getElementById('htfStrip');
    if (strip) strip.classList.toggle('hidden', !state.toggles.htf);
    if (!state.toggles.htf) return;
    const sym = symbol || state.panes[state.activePane].symbol;
    const results = {};
    await Promise.all(['15m', '1h', '4h'].map(async (tf) => {
      try {
        const res = await fetch(`${getRestBase()}/klines?symbol=${sym}&interval=${tf}&limit=50`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        const closes = raw.map((d) => Number(d[4]));
        const ema9 = calcEma(closes, 9), ema21 = calcEma(closes, 21);
        let dir = 'flat', label = 'FLAT';
        if (ema9 !== null && ema21 !== null) {
          const diffPct = ((ema9 - ema21) / ema21) * 100;
          if (diffPct > 0.05) { dir = 'up'; label = 'UP ↑'; }
          else if (diffPct < -0.05) { dir = 'down'; label = 'DOWN ↓'; }
        }
        results[tf] = dir;
        state.htfDirections[tf] = dir;
        const el = document.getElementById(`htf-${tf}`);
        if (el) { el.textContent = `${tf}: ${label}`; el.className = `htf-pill ${dir}`; }
      } catch (err) { console.error(`HTF ${tf} failed:`, err); }
    }));
    const noteEl = document.getElementById('htfBiasNote');
    if (noteEl) {
      const vals = Object.values(results);
      if (vals.filter((v) => v === 'up').length === 3) noteEl.textContent = 'All HTF BULLISH — cleaner longs';
      else if (vals.filter((v) => v === 'down').length === 3) noteEl.textContent = 'All HTF BEARISH — avoid counter-trend longs';
      else noteEl.textContent = 'Mixed HTF — watch for fakeouts at PDH/PDL';
    }
    updateSignalCoach();
  }

  // --- Klines & Historical Delta ---
  async function fetchKlines(symbol, interval, limit = 500) {
    const res = await fetch(`${getRestBase()}/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    return raw.map((d) => {
      const totalVol = Number(d[5]), buyVol = Number(d[9]), sellVol = Math.max(0, totalVol - buyVol);
      return { timestamp: Number(d[0]), open: Number(d[1]), high: Number(d[2]), low: Number(d[3]), close: Number(d[4]), volume: totalVol, buyVol, sellVol, delta: buyVol - sellVol };
    });
  }

  function syncDeltaHistoryForPane(pane) {
    if (!pane.bars || pane.bars.length < 2) { pane.flow.history = []; return; }
    pane.flow.history = pane.bars.slice(-17, -1).map((b) => ({ ts: b.timestamp, delta: b.delta, buyVol: b.buyVol, sellVol: b.sellVol, absorb: detectAbsorption(b, b.delta, b.buyVol, b.sellVol) }));
  }

  // --- Per-Pane aggTrade Stream ---
  function getAutoTickStep(price) {
    if (price >= 20000) return 10;
    if (price >= 2000) return 1;
    if (price >= 200) return 0.5;
    if (price >= 20) return 0.1;
    if (price >= 1) return 0.01;
    return 0.001;
  }
  function getBucketPrice(price) {
    const step = state.tickMode === 'auto' ? getAutoTickStep(price) : Number(state.tickMode);
    const rounded = Math.round(price / step) * step;
    const dec = step < 1 ? Math.max(0, Math.ceil(-Math.log10(step))) : 0;
    return Number(rounded.toFixed(dec));
  }
  function closePaneAggSocket(pane) {
    const f = pane.flow;
    if (f.reconnectTimer) { clearTimeout(f.reconnectTimer); f.reconnectTimer = null; }
    if (f.ws) { f.ws.onclose = null; f.ws.close(); f.ws = null; }
    f.online = false;
  }
  function connectPaneAggTrade(pane) {
    closePaneAggSocket(pane);
    if (pane.flow.symbol !== pane.symbol) { pane.flow = createEmptyFlow(pane.symbol); syncDeltaHistoryForPane(pane); }
    const ws = new WebSocket(getAggTradeWsUrl(pane.symbol));
    pane.flow.ws = ws;
    ws.onopen = () => { pane.flow.online = true; if (pane.id === state.activePane) scheduleRenderActiveFlow(); };
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.p || !msg.q) return;
      const price = Number(msg.p), qty = Number(msg.q), isSell = msg.m === true, usd = price * qty, f = pane.flow;
      const latestBar = pane.bars[pane.bars.length - 1];
      if (latestBar && f.candleTs !== latestBar.timestamp) {
        if (f.candleTs > 0) {
          const prevBar = pane.bars[pane.bars.length - 2] || latestBar;
          f.history.push({ ts: f.candleTs, delta: f.candleDelta, buyVol: f.buyVol, sellVol: f.sellVol, absorb: detectAbsorption(prevBar, f.candleDelta, f.buyVol, f.sellVol) });
          if (f.history.length > 20) f.history.shift();
        }
        f.candleTs = latestBar.timestamp; f.candleDelta = 0; f.buyVol = 0; f.sellVol = 0; f.buckets = {};
      }
      if (isSell) { f.cvd -= qty; f.candleDelta -= qty; f.sellVol += qty; } else { f.cvd += qty; f.candleDelta += qty; f.buyVol += qty; }
      f.cvdSeries.push(f.cvd); if (f.cvdSeries.length > 160) f.cvdSeries.shift();
      const bKey = getBucketPrice(price);
      if (!f.buckets[bKey]) f.buckets[bKey] = { bid: 0, ask: 0 };
      if (isSell) f.buckets[bKey].bid += qty; else f.buckets[bKey].ask += qty;
      if (state.toggles.tape && usd >= state.tapeMinUsd) { f.tape.unshift({ ts: Date.now(), price, usd, isSell }); if (f.tape.length > 40) f.tape.pop(); }
      if (pane.id === state.activePane && state.mode === 'execution') scheduleRenderActiveFlow();
    };
    ws.onerror = () => { pane.flow.online = false; if (pane.id === state.activePane) scheduleRenderActiveFlow(); };
    ws.onclose = () => {
      pane.flow.online = false;
      if (pane.id === state.activePane) scheduleRenderActiveFlow();
      if (pane.id < state.layout) pane.flow.reconnectTimer = setTimeout(() => connectPaneAggTrade(pane), 3000);
    };
  }

  function scheduleRenderActiveFlow() {
    if (state.renderScheduled) return;
    state.renderScheduled = true;
    requestAnimationFrame(() => { state.renderScheduled = false; renderActiveOrderFlow(); });
  }

  function renderActiveOrderFlow() {
    const pane = state.panes[state.activePane], f = pane.flow;
    document.getElementById('cvdActiveSym').textContent = `LIVE CVD · ${pane.symbol}`;
    const aggEl = document.getElementById('aggStatus');
    if (aggEl) { aggEl.textContent = f.online ? 'aggTrade LIVE' : 'aggTrade OFF'; aggEl.className = `agg-pill ${f.online ? 'online' : 'offline'}`; }
    const totalEl = document.getElementById('cvdTotal'), barDeltaEl = document.getElementById('cvdBarDelta');
    totalEl.textContent = `${f.cvd >= 0 ? '+' : ''}${formatVol(f.cvd)}`; totalEl.className = f.cvd >= 0 ? 'pos-long' : 'pos-short';
    barDeltaEl.textContent = `${f.candleDelta >= 0 ? '+' : ''}${formatVol(f.candleDelta)}`; barDeltaEl.className = f.candleDelta >= 0 ? 'pos-long' : 'pos-short';
    document.getElementById('cvdBuyVol').textContent = formatVol(f.buyVol);
    document.getElementById('cvdSellVol').textContent = formatVol(f.sellVol);
    document.getElementById('fpSymbol').textContent = `${pane.symbol} · ${pane.interval}`;
    document.getElementById('tapeSymbol').textContent = pane.symbol;

    const biasEl = document.getElementById('cvdBiasBadge');
    const ratio = (f.buyVol + f.sellVol) > 0 ? f.candleDelta / (f.buyVol + f.sellVol) : 0;
    if (ratio > 0.08) { biasEl.textContent = 'BUYING'; biasEl.className = 'bias-pill buying'; }
    else if (ratio < -0.08) { biasEl.textContent = 'SELLING'; biasEl.className = 'bias-pill selling'; }
    else { biasEl.textContent = 'FLAT'; biasEl.className = 'bias-pill flat'; }

    const divEl = document.getElementById('cvdDivBadge'), cvdDiv = detectCvdDivergence(pane);
    if (cvdDiv === 'bull') { divEl.textContent = 'BULL CVD DIV'; divEl.className = 'div-pill bull'; }
    else if (cvdDiv === 'bear') { divEl.textContent = 'BEAR CVD DIV'; divEl.className = 'div-pill bear'; }
    else divEl.className = 'div-pill hidden';

    const latestBar = pane.bars[pane.bars.length - 1], abs = detectAbsorption(latestBar, f.candleDelta, f.buyVol, f.sellVol), absEl = document.getElementById('absorbBadge');
    if (abs === 'bull') { absEl.textContent = 'BULL ABSORB'; absEl.className = 'absorb-pill bull'; }
    else if (abs === 'bear') { absEl.textContent = 'BEAR ABSORB'; absEl.className = 'absorb-pill bear'; }
    else absEl.className = 'absorb-pill hidden';

    const lineEl = document.getElementById('cvdLine'), zeroEl = document.getElementById('cvdZeroLine');
    if (lineEl && f.cvdSeries.length > 1) {
      const series = f.cvdSeries, rawMin = Math.min(...series), rawMax = Math.max(...series), range = Math.max(rawMax - rawMin, 0.0001);
      const minV = rawMin - range * 0.12, maxV = rawMax + range * 0.12, span = maxV - minV, w = 800, h = 58, pad = 4;
      lineEl.setAttribute('points', series.map((v, i) => `${((i / (series.length - 1)) * w).toFixed(1)},${(h - pad - ((v - minV) / span) * (h - pad * 2)).toFixed(1)}`).join(' '));
      const midY = h - pad - (((rawMin + rawMax) / 2 - minV) / span) * (h - pad * 2);
      zeroEl.setAttribute('y1', midY.toFixed(1)); zeroEl.setAttribute('y2', midY.toFixed(1));
      lineEl.setAttribute('stroke', series[series.length - 1] >= series[0] ? '#00e676' : '#ff1744');
    }

    const dhBox = document.getElementById('deltaHistoryBox');
    dhBox.innerHTML = f.history.length === 0 ? `<span style="font-size:10px;color:var(--muted);">No closed candles yet</span>` : f.history.map((item) => {
      const cls = item.delta > 0 ? 'up' : (item.delta < 0 ? 'down' : 'flat');
      const absTag = item.absorb === 'bull' ? ' · ABS↑' : (item.absorb === 'bear' ? ' · ABS↓' : '');
      return `<span class="dh-pill ${cls}">${formatShortTime(item.ts)} ${item.delta > 0 ? '+' : ''}${formatVol(item.delta)}${absTag}</span>`;
    }).join('');
    dhBox.scrollLeft = dhBox.scrollWidth;

    const box = document.getElementById('footprintBox'), fpPocEl = document.getElementById('fpPoc'), stackEl = document.getElementById('fpStackBadge');
    const prices = Object.keys(f.buckets).map(Number).sort((a, b) => b - a).slice(0, 40);
    if (prices.length === 0) { fpPocEl.textContent = '--'; f.lastPocPrice = null; stackEl.className = 'stack-pill hidden'; box.innerHTML = `<div class="fp-empty">Waiting for live aggTrade ticks...</div>`; }
    else {
      let maxSideVol = 0.0001, pocPrice = prices[0], pocTotal = -1;
      const rows = prices.map((p, idx) => {
        const { bid, ask } = f.buckets[p];
        if (bid > maxSideVol) maxSideVol = bid; if (ask > maxSideVol) maxSideVol = ask;
        if (bid + ask > pocTotal) { pocTotal = bid + ask; pocPrice = p; }
        const belowBid = prices[idx + 1] !== undefined ? f.buckets[prices[idx + 1]].bid : 0;
        const aboveAsk = prices[idx - 1] !== undefined ? f.buckets[prices[idx - 1]].ask : 0;
        return { p, bid, ask, buyImb: ask > 0 && (belowBid === 0 ? ask >= 0.05 : ask >= belowBid * 3), sellImb: bid > 0 && (aboveAsk === 0 ? bid >= 0.05 : bid >= aboveAsk * 3), stackedBuy: false, stackedSell: false };
      });
      f.lastPocPrice = pocPrice;
      let buyRun = 0, sellRun = 0, hasSB = false, hasSS = false;
      if (state.toggles.stacked) {
        rows.forEach((r, idx) => {
          buyRun = r.buyImb ? buyRun + 1 : 0; sellRun = r.sellImb ? sellRun + 1 : 0;
          if (buyRun >= 3) { hasSB = true; for (let k = idx; k > idx - buyRun; k--) rows[k].stackedBuy = true; }
          if (sellRun >= 3) { hasSS = true; for (let k = idx; k > idx - sellRun; k--) rows[k].stackedSell = true; }
        });
      }
      if (hasSB && !hasSS) { stackEl.textContent = '3+ STACKED BUY IMB'; stackEl.className = 'stack-pill buy'; }
      else if (hasSS && !hasSB) { stackEl.textContent = '3+ STACKED SELL IMB'; stackEl.className = 'stack-pill sell'; }
      else if (hasSB && hasSS) { stackEl.textContent = 'DUAL STACKED IMB'; stackEl.className = 'stack-pill buy'; }
      else stackEl.className = 'stack-pill hidden';
      fpPocEl.textContent = formatPrice(pocPrice);
      box.innerHTML = rows.map((r) => `<div class="fp-row ${r.p === pocPrice ? 'is-poc' : ''} ${r.stackedBuy ? 'stacked-buy' : ''} ${r.stackedSell ? 'stacked-sell' : ''}"><div class="fp-cell bid ${r.sellImb ? 'imb-sell' : ''}"><span class="bar" style="width:${Math.min(100, (r.bid / maxSideVol) * 100).toFixed(1)}%"></span>${formatVol(r.bid)}</div><div class="fp-price">${formatPrice(r.p)}</div><div class="fp-cell ask ${r.buyImb ? 'imb-buy' : ''}"><span class="bar" style="width:${Math.min(100, (r.ask / maxSideVol) * 100).toFixed(1)}%"></span>${formatVol(r.ask)}</div></div>`).join('');
    }

    const tapeBox = document.getElementById('tapeBox');
    if (tapeBox) {
      if (!state.toggles.tape) tapeBox.innerHTML = `<div class="fp-empty">Tape paused (enable in Tools tab)</div>`;
      else if (f.tape.length === 0) tapeBox.innerHTML = `<div class="fp-empty">No prints ≥ ${formatUsd(state.tapeMinUsd)} yet...</div>`;
      else tapeBox.innerHTML = f.tape.map((t) => `<div class="tape-row ${t.isSell ? 'sell' : 'buy'}"><span>${formatTapeTime(t.ts)}</span><span>${formatPrice(t.price)}</span><span>${formatUsd(t.usd)}</span></div>`).join('');
    }

    updateSignalCoach();
  }

  // --- Watchlist ---
  async function fetchWatchlistTickers() {
    if (state.watchlist.length === 0) return;
    try {
      let data = [];
      if (state.market === 'futures') {
        const res = await fetch(`${getRestBase('futures')}/ticker/24hr`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const all = await res.json();
        const set = new Set(state.watchlist);
        data = all.filter((item) => set.has(item.symbol));
      } else {
        const encoded = encodeURIComponent(JSON.stringify(state.watchlist));
        const res = await fetch(`${getRestBase('spot')}/ticker/24hr?symbols=${encoded}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      }
      data.forEach((item) => { state.watchlistData[item.symbol] = { price: Number(item.lastPrice), pct: Number(item.priceChangePercent) }; });
      renderWatchlist();
    } catch (err) { console.error('Watchlist fetch failed:', err); }
  }

  function renderWatchlist() {
    const box = document.getElementById('watchlistBox');
    if (!box) return;
    const activeSym = state.panes[state.activePane]?.symbol;
    box.innerHTML = '';
    state.watchlist.forEach((sym) => {
      const data = state.watchlistData[sym] || {}, pct = data.pct;
      const row = document.createElement('div');
      row.className = `wl-row ${sym === activeSym ? 'active' : ''}`;
      row.innerHTML = `<div class="wl-left"><span class="wl-sym">${sym.replace(/USDT$/, '')}</span><span class="wl-base">${sym}</span></div><div style="display:flex;align-items:center;"><div class="wl-right"><span class="wl-price">${formatPrice(data.price)}</span><span class="wl-chg ${pct === undefined ? '' : (pct >= 0 ? 'up' : 'down')}">${pct === undefined ? '--' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`}</span></div><button class="wl-del" title="Remove">✕</button></div>`;
      row.onclick = (e) => {
        if (e.target.classList.contains('wl-del')) return;
        const pane = state.panes[state.activePane];
        pane.symbol = sym;
        document.getElementById('symbolInput').value = sym;
        loadPaneData(pane); refreshHtfTrends(sym); renderWatchlist();
      };
      row.querySelector('.wl-del').onclick = (e) => { e.stopPropagation(); state.watchlist = state.watchlist.filter((s) => s !== sym); persistState(); renderWatchlist(); };
      box.appendChild(row);
    });
  }

  // --- Persistence ---
  function applyTogglesToUi() {
    document.getElementById('togCoach').checked = state.toggles.coach;
    document.getElementById('togHtf').checked = state.toggles.htf;
    document.getElementById('togPdh').checked = state.toggles.pdh;
    document.getElementById('togLiq').checked = state.toggles.liq;
    document.getElementById('togVolProfile').checked = state.toggles.volProfile;
    document.getElementById('togTradeLines').checked = state.toggles.tradeLines;
    document.getElementById('togAbsorb').checked = state.toggles.absorb;
    document.getElementById('togStacked').checked = state.toggles.stacked;
    document.getElementById('togCvdDiv').checked = state.toggles.cvdDiv;
    document.getElementById('togTape').checked = state.toggles.tape;
  }

  async function loadPersistentState() {
    const saved = await window.electronAPI.loadState();
    if (!saved) return;
    if (Array.isArray(saved.watchlist) && saved.watchlist.length > 0) state.watchlist = saved.watchlist;
    if (saved.toggles) state.toggles = { ...state.toggles, ...saved.toggles };
    if (typeof saved.balance === 'number') state.balance = saved.balance;
    if (Array.isArray(saved.positions)) state.positions = saved.positions;
    if (Array.isArray(saved.openOrders)) state.openOrders = saved.openOrders;
    if (Array.isArray(saved.orderHistory)) state.orderHistory = saved.orderHistory;
    if (Array.isArray(saved.history)) state.history = saved.history;
    if (Array.isArray(saved.alerts)) state.alerts = saved.alerts;
    if (saved.telegram) state.telegram = saved.telegram;
    document.getElementById('tgToken').value = state.telegram.botToken || '';
    document.getElementById('tgChatId').value = state.telegram.chatId || '';
    applyTogglesToUi();
  }

  function persistState() {
    window.electronAPI.saveState({ watchlist: state.watchlist, toggles: state.toggles, balance: state.balance, positions: state.positions, openOrders: state.openOrders, orderHistory: state.orderHistory.slice(0, 100), history: state.history.slice(0, 100), alerts: state.alerts, telegram: state.telegram });
  }

  // --- RSI & Notifications ---
  function computeRsiSeries(bars, period = 14) {
    const closes = bars.map((b) => b.close), out = [];
    if (closes.length <= period) return out;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) { const diff = closes[i] - closes[i - 1]; if (diff >= 0) gains += diff; else losses -= diff; }
    let avgGain = gains / period, avgLoss = losses / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = period + 1; i < closes.length; i++) { const diff = closes[i] - closes[i - 1]; avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period; avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period; out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss); }
    return out;
  }

  async function fireAlert(title, message) {
    await window.electronAPI.notifyDesktop(title, message);
    if (state.telegram.botToken && state.telegram.chatId) await window.electronAPI.sendTelegram(state.telegram.botToken, state.telegram.chatId, `<b>${title}</b>\n${message}`);
  }

  // --- Chart Engine ---
  function parsePeriod(tf) {
    return { '1m': { span: 1, type: 'minute' }, '5m': { span: 5, type: 'minute' }, '15m': { span: 15, type: 'minute' }, '1h': { span: 1, type: 'hour' }, '4h': { span: 4, type: 'hour' }, '1d': { span: 1, type: 'day' } }[tf] || { span: 15, type: 'minute' };
  }
  function refreshChartData(pane) {
    if (!pane.chart) return;
    pane.chart.setSymbol({ ticker: pane.symbol, pricePrecision: getPricePrecision(pane.lastPrice || 1), volumePrecision: 2 });
    pane.chart.setPeriod(parsePeriod(pane.interval));
  }
  function initChart(pane) {
    pane.chart = klinecharts.init(document.getElementById(`chart-${pane.id}`), {
      styles: {
        grid: { horizontal: { color: 'rgba(255,255,255,0.04)' }, vertical: { color: 'rgba(255,255,255,0.04)' } },
        candle: { bar: { upColor: '#00e676', downColor: '#ff1744', upBorderColor: '#00e676', downBorderColor: '#ff1744', upWickColor: '#00e676', downWickColor: '#ff1744' } },
        crosshair: { horizontal: { line: { color: '#00e5ff' }, text: { backgroundColor: '#00e5ff', color: '#050a14' } }, vertical: { line: { color: '#00e5ff' }, text: { backgroundColor: '#00e5ff', color: '#050a14' } } }
      }
    });
    pane.chart.setDataLoader({
      getBars: ({ type, callback }) => {
        if (type === 'init') callback((state.replay.active && state.replay.paneId === pane.id) ? state.replay.fullBars.slice(0, state.replay.index) : pane.bars, false);
        else callback([], false);
      },
      subscribeBar: ({ callback }) => { pane.onBar = callback; },
      unsubscribeBar: () => { pane.onBar = null; }
    });
    pane.chart.createIndicator('VOL');
    pane.chart.createIndicator('EMA', false, { id: 'candle_pane' });
  }
  function closePaneSocket(pane) {
    if (pane.reconnectTimer) { clearTimeout(pane.reconnectTimer); pane.reconnectTimer = null; }
    if (pane.ws) { pane.ws.onclose = null; pane.ws.close(); pane.ws = null; }
  }
  async function loadPaneData(pane) {
    closePaneSocket(pane); closePaneAggSocket(pane);
    try {
      const bars = await fetchKlines(pane.symbol, pane.interval, 500);
      pane.bars = bars; pane.lastPrice = bars[bars.length - 1]?.close || 0;
      pane.flow = createEmptyFlow(pane.symbol); syncDeltaHistoryForPane(pane);
      refreshChartData(pane); await fetchPreviousDayLevels(pane);
      if (pane.id === state.activePane) {
        document.getElementById('livePrice').textContent = formatPrice(pane.lastPrice);
        updateSweepBadge(pane); renderActiveOrderFlow(); updateTradePreview(); updateSignalCoach();
      }
      connectWebSocket(pane); connectPaneAggTrade(pane);
    } catch (err) { console.error(`Failed loading ${pane.symbol} (${state.market}):`, err); }
  }
  function connectWebSocket(pane) {
    closePaneSocket(pane);
    const ws = new WebSocket(getWsUrl(pane.symbol, pane.interval));
    pane.ws = ws;
    ws.onopen = () => { if (pane.id === state.activePane) document.getElementById('connStatus').className = 'status-dot online'; };
    ws.onmessage = (event) => {
      if (state.replay.active && state.replay.paneId === pane.id) return;
      const msg = JSON.parse(event.data);
      if (!msg.k) return;
      const k = msg.k, totalVol = Number(k.v), buyVol = Number(k.V || 0), sellVol = Math.max(0, totalVol - buyVol);
      const bar = { timestamp: Number(k.t), open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: totalVol, buyVol, sellVol, delta: buyVol - sellVol };
      pane.lastPrice = bar.close;
      const last = pane.bars[pane.bars.length - 1];
      if (last && last.timestamp === bar.timestamp) pane.bars[pane.bars.length - 1] = bar;
      else { pane.bars.push(bar); if (pane.bars.length > 600) pane.bars.shift(); }
      if (pane.onBar) pane.onBar(bar);
      if (pane.id === state.activePane) { document.getElementById('livePrice').textContent = formatPrice(bar.close); updateSweepBadge(pane); updateTradePreview(); updateSignalCoach(); }
      evaluateLimitOrders(pane.symbol, bar.close); evaluatePositions(pane.symbol, bar.close); evaluateAlerts(pane);
    };
    ws.onclose = () => {
      if (pane.id === state.activePane) document.getElementById('connStatus').className = 'status-dot offline';
      if (pane.id < state.layout) pane.reconnectTimer = setTimeout(() => connectWebSocket(pane), 3000);
    };
  }
  function evaluateAlerts(pane) {
    const rsiSeries = computeRsiSeries(pane.bars, 14), currentRsi = rsiSeries[rsiSeries.length - 1];
    let changed = false;
    state.alerts = state.alerts.filter((a) => {
      if (a.symbol !== pane.symbol) return true;
      const hit = (a.type === 'price_above' && pane.lastPrice >= a.value) || (a.type === 'price_below' && pane.lastPrice <= a.value) || (a.type === 'rsi_above' && currentRsi >= a.value) || (a.type === 'rsi_below' && currentRsi <= a.value);
      if (hit) { fireAlert(`Alert: ${a.symbol}`, `${a.type} ${a.value} (Now: ${pane.lastPrice})`); changed = true; return false; }
      return true;
    });
    if (changed) { renderAlerts(); persistState(); }
  }

  // --- Binance-Style Isolated Futures Paper Trading + Journal ---
  function calcLiqPrice(entry, lev, side) {
    if (!entry || !lev) return 0;
    const mm = 0.004;
    return side === 'LONG' ? entry * (1 - 1 / lev + mm) : entry * (1 + 1 / lev - mm);
  }
  function updateTradePreview() {
    const pane = state.panes[state.activePane], mark = pane.lastPrice || 0;
    const entry = state.trade.orderType === 'limit' ? (Number(document.getElementById('orderLimitPrice').value) || mark) : mark;
    const margin = Number(document.getElementById('orderSize').value) || 0, lev = state.trade.leverage, notional = margin * lev;
    const qty = entry > 0 ? notional / entry : 0;
    document.getElementById('tradeMarkPrice').textContent = formatPrice(mark);
    document.getElementById('prevPosSize').textContent = `$${notional.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    document.getElementById('prevLiq').textContent = entry > 0 ? `${formatPrice(calcLiqPrice(entry, lev, 'LONG'))} / ${formatPrice(calcLiqPrice(entry, lev, 'SHORT'))}` : '-- / --';
    const tpVal = Number(document.getElementById('orderTP').value), slVal = Number(document.getElementById('orderSL').value);
    document.getElementById('tpPreview').textContent = (tpVal && qty) ? `(~+$${(Math.abs(tpVal - entry) * qty).toFixed(2)})` : '';
    document.getElementById('slPreview').textContent = (slVal && qty) ? `(~-$${(Math.abs(entry - slVal) * qty).toFixed(2)})` : '';
  }
  function placeOrder(side) {
    const pane = state.panes[state.activePane], mark = pane.lastPrice, margin = Number(document.getElementById('orderSize').value) || 0, lev = state.trade.leverage;
    if (!mark || margin <= 0 || margin > state.balance) return;
    const sl = Number(document.getElementById('orderSL').value) || null, tp = Number(document.getElementById('orderTP').value) || null, nowStr = formatShortTime(Date.now());
    if (state.trade.orderType === 'limit') {
      const limitPrice = Number(document.getElementById('orderLimitPrice').value);
      if (!limitPrice || limitPrice <= 0) return;
      state.balance -= margin;
      state.openOrders.push({ id: Date.now(), time: nowStr, symbol: pane.symbol, side, limitPrice, margin, leverage: lev, sl, tp });
      renderDock(); refreshAllTradeLines(); persistState(); return;
    }
    const notional = margin * lev, fee = notional * state.trade.takerFee;
    state.balance -= (margin + fee);
    state.positions.push({ id: Date.now(), symbol: pane.symbol, side, leverage: lev, entry: mark, margin, qty: notional / mark, liqPrice: calcLiqPrice(mark, lev, side), sl, tp });
    state.orderHistory.unshift({ time: nowStr, symbol: pane.symbol, type: 'MARKET', side, lev, orderPrice: mark, fillPrice: mark, margin, status: 'Filled' });
    renderDock(); refreshAllTradeLines(); persistState();
  }
  function evaluateLimitOrders(symbol, price) {
    let changed = false;
    [...state.openOrders].forEach((o) => {
      if (o.symbol !== symbol) return;
      if ((o.side === 'LONG' && price <= o.limitPrice) || (o.side === 'SHORT' && price >= o.limitPrice)) {
        const notional = o.margin * o.leverage, fee = notional * state.trade.makerFee;
        state.balance -= fee;
        state.positions.push({ id: Date.now() + Math.random(), symbol: o.symbol, side: o.side, leverage: o.leverage, entry: o.limitPrice, margin: o.margin, qty: notional / o.limitPrice, liqPrice: calcLiqPrice(o.limitPrice, o.leverage, o.side), sl: o.sl, tp: o.tp });
        state.orderHistory.unshift({ time: formatShortTime(Date.now()), symbol: o.symbol, type: 'LIMIT', side: o.side, lev: o.leverage, orderPrice: o.limitPrice, fillPrice: o.limitPrice, margin: o.margin, status: 'Filled' });
        state.openOrders = state.openOrders.filter((x) => x.id !== o.id);
        fireAlert(`Limit Filled: ${o.side} ${o.symbol}`, `${o.leverage}× @ ${formatPrice(o.limitPrice)}`);
        changed = true;
      }
    });
    if (changed) { renderDock(); refreshAllTradeLines(); persistState(); }
  }
  function closePosition(id, exitPrice, reason = 'Manual', fraction = 1) {
    const idx = state.positions.findIndex((p) => p.id === id);
    if (idx === -1) return;
    const p = state.positions[idx], closeQty = p.qty * fraction, closeMargin = p.margin * fraction;
    const grossPnl = p.side === 'LONG' ? (exitPrice - p.entry) * closeQty : (p.entry - exitPrice) * closeQty;
    const fee = reason === 'LIQUIDATED' ? 0 : (closeQty * exitPrice * state.trade.takerFee);
    const netPnl = reason === 'LIQUIDATED' ? -closeMargin : (grossPnl - fee);
    state.balance = Math.max(0, state.balance + closeMargin + netPnl);
    state.history.unshift({ time: formatShortTime(Date.now()), symbol: p.symbol, side: p.side, lev: p.leverage || 1, entry: p.entry, exit: exitPrice, margin: closeMargin, pnl: netPnl, reason: fraction < 1 ? '50% Close' : reason });
    if (fraction >= 1) state.positions.splice(idx, 1); else { p.qty -= closeQty; p.margin -= closeMargin; }
    renderDock(); refreshAllTradeLines(); persistState();
  }
  function evaluatePositions(symbol, price) {
    [...state.positions].forEach((p) => {
      if (p.symbol !== symbol) return;
      if (p.liqPrice && ((p.side === 'LONG' && price <= p.liqPrice) || (p.side === 'SHORT' && price >= p.liqPrice))) { closePosition(p.id, price, 'LIQUIDATED'); fireAlert(`LIQUIDATED: ${p.side} ${p.symbol}`, `Hit Liq Price ${formatPrice(p.liqPrice)}`); return; }
      if (p.side === 'LONG' && ((p.sl && price <= p.sl) || (p.tp && price >= p.tp))) closePosition(p.id, price, p.sl && price <= p.sl ? 'SL Hit' : 'TP Hit');
      if (p.side === 'SHORT' && ((p.sl && price >= p.sl) || (p.tp && price <= p.tp))) closePosition(p.id, price, p.sl && price >= p.sl ? 'SL Hit' : 'TP Hit');
    });
    renderDock();
  }
  function renderDock() {
    let totalUnrealized = 0;
    const posTbody = document.getElementById('positionsTbody');
    if (state.positions.length === 0) posTbody.innerHTML = `<tr><td colspan="10" class="bn-empty">No open positions</td></tr>`;
    else {
      posTbody.innerHTML = '';
      state.positions.forEach((p) => {
        const mark = (state.panes.find((x) => x.symbol === p.symbol) || state.panes[state.activePane]).lastPrice || p.entry;
        const pnl = p.side === 'LONG' ? (mark - p.entry) * p.qty : (p.entry - mark) * p.qty;
        const roe = p.margin > 0 ? (pnl / p.margin) * 100 : 0;
        totalUnrealized += pnl;
        const tr = document.createElement('tr');
        tr.innerHTML = `<td><strong>${p.symbol}</strong></td><td><span class="${p.side === 'LONG' ? 'pos-long' : 'pos-short'}">${p.side}</span><span class="bn-badge-lev">${p.leverage || 1}×</span></td><td>$${(p.margin * (p.leverage || 1)).toFixed(2)}</td><td>$${p.margin.toFixed(2)}</td><td>${formatPrice(p.entry)}</td><td>${formatPrice(mark)}</td><td class="bn-liq">${p.liqPrice ? formatPrice(p.liqPrice) : '--'}</td><td>${p.tp ? formatPrice(p.tp) : '--'} / ${p.sl ? formatPrice(p.sl) : '--'}</td><td class="${pnl >= 0 ? 'pos-long' : 'pos-short'}">${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)} (${roe >= 0 ? '+' : ''}${roe.toFixed(1)}%)</td><td><button class="bn-btn-sm btn-tpsl">TP/SL</button><button class="bn-btn-sm btn-half">50%</button><button class="bn-btn-sm bn-btn-danger btn-full">Close</button></td>`;
        tr.querySelector('.btn-tpsl').onclick = () => {
          const newTp = prompt(`New Take Profit for ${p.symbol} (leave blank to clear):`, p.tp ?? '');
          if (newTp === null) return;
          const newSl = prompt(`New Stop Loss for ${p.symbol} (leave blank to clear):`, p.sl ?? '');
          if (newSl === null) return;
          p.tp = newTp.trim() === '' ? null : Number(newTp);
          p.sl = newSl.trim() === '' ? null : Number(newSl);
          renderDock(); refreshAllTradeLines(); persistState();
        };
        tr.querySelector('.btn-half').onclick = () => closePosition(p.id, mark, 'Manual', 0.5);
        tr.querySelector('.btn-full').onclick = () => closePosition(p.id, mark, 'Manual', 1);
        posTbody.appendChild(tr);
      });
    }

    const ordTbody = document.getElementById('openOrdersTbody');
    if (state.openOrders.length === 0) ordTbody.innerHTML = `<tr><td colspan="8" class="bn-empty">No open limit orders</td></tr>`;
    else {
      ordTbody.innerHTML = state.openOrders.map((o) => `<tr><td>${o.time || '--'}</td><td><strong>${o.symbol}</strong></td><td>LIMIT</td><td><span class="${o.side === 'LONG' ? 'pos-long' : 'pos-short'}">${o.side}</span><span class="bn-badge-lev">${o.leverage}×</span></td><td>${formatPrice(o.limitPrice)}</td><td>$${o.margin.toFixed(2)}</td><td>${o.tp ? formatPrice(o.tp) : '--'} / ${o.sl ? formatPrice(o.sl) : '--'}</td><td><button class="bn-btn-sm bn-btn-danger" data-oid="${o.id}">Cancel</button></td></tr>`).join('');
      ordTbody.querySelectorAll('button').forEach((b) => {
        b.onclick = () => {
          const oid = Number(b.dataset.oid), ord = state.openOrders.find((x) => x.id === oid);
          if (ord) { state.balance += ord.margin; state.orderHistory.unshift({ time: formatShortTime(Date.now()), symbol: ord.symbol, type: 'LIMIT', side: ord.side, lev: ord.leverage, orderPrice: ord.limitPrice, fillPrice: null, margin: ord.margin, status: 'Canceled' }); state.openOrders = state.openOrders.filter((x) => x.id !== oid); renderDock(); refreshAllTradeLines(); persistState(); }
        };
      });
    }

    const ordHistTbody = document.getElementById('orderHistoryTbody');
    ordHistTbody.innerHTML = state.orderHistory.length === 0 ? `<tr><td colspan="8" class="bn-empty">No order history yet</td></tr>` : state.orderHistory.slice(0, 50).map((oh) => `<tr><td>${oh.time || '--'}</td><td><strong>${oh.symbol}</strong></td><td>${oh.type}</td><td><span class="${oh.side === 'LONG' ? 'pos-long' : 'pos-short'}">${oh.side}</span><span class="bn-badge-lev">${oh.lev}×</span></td><td>${formatPrice(oh.orderPrice)}</td><td>${oh.fillPrice ? formatPrice(oh.fillPrice) : '--'}</td><td>$${Number(oh.margin || 0).toFixed(2)}</td><td style="color:${oh.status === 'Filled' ? '#00e676' : '#94a3b8'};">${oh.status}</td></tr>`).join('');

    const posHistTbody = document.getElementById('posHistoryTbody');
    const wins = state.history.filter((h) => h.pnl > 0), losses = state.history.filter((h) => h.pnl <= 0);
    const grossWin = wins.reduce((a, b) => a + b.pnl, 0), grossLoss = Math.abs(losses.reduce((a, b) => a + b.pnl, 0)), netPnl = grossWin - grossLoss;
    document.getElementById('statWinRate').textContent = `${state.history.length > 0 ? ((wins.length / state.history.length) * 100).toFixed(1) : '0.0'}%`;
    const netEl = document.getElementById('statNetPnl'); netEl.textContent = `${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)}`; netEl.className = netPnl >= 0 ? 'pos-long' : 'pos-short';
    document.getElementById('statPF').textContent = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : (grossWin > 0 ? '∞' : '0.00');
    document.getElementById('statAvgWin').textContent = `$${(wins.length > 0 ? grossWin / wins.length : 0).toFixed(2)}`;
    document.getElementById('statAvgLoss').textContent = `-$${(losses.length > 0 ? grossLoss / losses.length : 0).toFixed(2)}`;
    posHistTbody.innerHTML = state.history.length === 0 ? `<tr><td colspan="8" class="bn-empty">No closed positions yet</td></tr>` : state.history.slice(0, 50).map((h) => `<tr><td>${h.time || '--'}</td><td><strong>${h.symbol}</strong></td><td><span class="${h.side === 'LONG' ? 'pos-long' : 'pos-short'}">${h.side}</span><span class="bn-badge-lev">${h.lev || 1}×</span></td><td>${formatPrice(h.entry)}</td><td>${formatPrice(h.exit)}</td><td>$${Number(h.margin || 0).toFixed(2)}</td><td class="${h.pnl >= 0 ? 'pos-long' : 'pos-short'}">${h.pnl >= 0 ? '+' : ''}$${h.pnl.toFixed(2)}</td><td>${h.reason}</td></tr>`).join('');

    const locked = state.positions.reduce((a, p) => a + p.margin, 0) + state.openOrders.reduce((a, o) => a + o.margin, 0);
    document.getElementById('equityVal').textContent = `$${(state.balance + locked + totalUnrealized).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    document.getElementById('balanceSub').textContent = `Avail: $${state.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} | uPnL: ${totalUnrealized >= 0 ? '+' : ''}$${totalUnrealized.toFixed(2)}`;
    document.getElementById('posCount').textContent = state.positions.length;
    document.getElementById('ordCount').textContent = state.openOrders.length;
    document.getElementById('ordHistCount').textContent = state.orderHistory.length;
    document.getElementById('posHistCount').textContent = state.history.length;
  }

  function renderAlerts() {
    const box = document.getElementById('alertsList');
    box.innerHTML = state.alerts.map((a, i) => `<div class="item-card"><div class="top"><span>${a.symbol} · ${a.type} ${a.value}</span><button class="btn-tiny" data-i="${i}">✕</button></div></div>`).join('');
    box.querySelectorAll('button').forEach((b) => b.onclick = () => { state.alerts.splice(Number(b.dataset.i), 1); renderAlerts(); persistState(); });
  }

  // --- Events ---
  function bindEvents() {
    document.querySelectorAll('.ws-tab').forEach((btn) => btn.onclick = () => setWorkspaceMode(btn.dataset.mode));
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.key === '1') { e.preventDefault(); setWorkspaceMode('scanner'); }
      if (e.ctrlKey && e.key === '2') { e.preventDefault(); setWorkspaceMode('execution'); }
      if (e.ctrlKey && e.key === '3') { e.preventDefault(); setWorkspaceMode('journal'); }
    });

    document.getElementById('marketType').onchange = (e) => {
      state.market = e.target.value;
      state.panes.forEach((pane) => { if (pane.id < state.layout) loadPaneData(pane); });
      refreshHtfTrends(state.panes[state.activePane].symbol);
      fetchWatchlistTickers();
    };
    document.getElementById('toggleFpBtn').onclick = () => { document.getElementById('footprintDock').classList.toggle('hidden'); state.panes.forEach((p) => p.chart && p.chart.resize()); };

    document.querySelectorAll('.bn-dock-tab').forEach((tab) => {
      tab.onclick = () => {
        document.querySelectorAll('.bn-dock-tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.bn-dock-panel').forEach((p) => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(`dtab-${tab.dataset.dtab}`).classList.add('active');
        if (state.mode === 'execution') {
          const dock = document.getElementById('bnDock');
          dock.classList.remove('collapsed');
          document.getElementById('toggleDockBtn').textContent = '▾ Collapse';
          setTimeout(() => state.panes.forEach((p) => p.chart && p.chart.resize()), 50);
        }
      };
    });
    document.getElementById('toggleDockBtn').onclick = (e) => {
      const dock = document.getElementById('bnDock');
      const collapsed = dock.classList.toggle('collapsed');
      e.target.textContent = collapsed ? '▴ Expand' : '▾ Collapse';
      setTimeout(() => state.panes.forEach((p) => p.chart && p.chart.resize()), 50);
    };
    document.getElementById('exportCsvBtn').onclick = () => {
      if (state.history.length === 0) return;
      const headers = ['Time', 'Symbol', 'Side', 'Leverage', 'Entry', 'Exit', 'Margin', 'RealizedPnL', 'Reason'];
      const rows = state.history.map((h) => [
        h.time || '',
        h.symbol,
        h.side,
        h.lev || 1,
        h.entry,
        h.exit,
        Number(h.margin || 0).toFixed(2),
        Number(h.pnl || 0).toFixed(2),
        h.reason || ''
      ]);
      const csv = [headers.join(','), ...rows.map((r) => r.map((v) => `"${v}"`).join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `apexchart_pro_journal_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    };
    document.getElementById('clearHistoryBtn').onclick = () => { state.history = []; state.orderHistory = []; renderDock(); persistState(); };

    document.querySelectorAll('.chart-pane').forEach((el) => {
      el.addEventListener('click', () => {
        document.querySelectorAll('.chart-pane').forEach((p) => p.classList.remove('active'));
        el.classList.add('active');
        state.activePane = Number(el.dataset.pane);
        const pane = state.panes[state.activePane];
        document.getElementById('symbolInput').value = pane.symbol;
        document.getElementById('livePrice').textContent = formatPrice(pane.lastPrice);
        document.getElementById('connStatus').className = `status-dot ${pane.flow.online ? 'online' : 'offline'}`;
        updateSweepBadge(pane); refreshHtfTrends(pane.symbol); renderActiveOrderFlow(); renderWatchlist(); updateTradePreview(); updateSignalCoach();
      });
      el.addEventListener('dblclick', () => {
        if (state.mode === 'scanner') setWorkspaceMode('execution');
      });
    });

    document.getElementById('loadSymbolBtn').onclick = () => {
      let sym = document.getElementById('symbolInput').value.trim().toUpperCase();
      if (!sym) return;
      if (!sym.endsWith('USDT')) sym += 'USDT';
      const pane = state.panes[state.activePane];
      pane.symbol = sym; document.getElementById('symbolInput').value = sym;
      loadPaneData(pane); refreshHtfTrends(sym); renderWatchlist();
    };
    document.getElementById('addWatchlistBtn').onclick = () => {
      let sym = document.getElementById('watchlistInput').value.trim().toUpperCase();
      if (!sym) return;
      if (!sym.endsWith('USDT')) sym += 'USDT';
      if (!state.watchlist.includes(sym)) { state.watchlist.push(sym); document.getElementById('watchlistInput').value = ''; persistState(); fetchWatchlistTickers(); }
    };
    document.getElementById('resetCvdBtn').onclick = () => {
      const pane = state.panes[state.activePane];
      pane.flow.cvd = 0; pane.flow.candleDelta = 0; pane.flow.buyVol = 0; pane.flow.sellVol = 0; pane.flow.cvdSeries = [0]; pane.flow.buckets = {}; pane.flow.tape = []; pane.flow.lastPocPrice = null;
      renderActiveOrderFlow();
    };
    document.getElementById('fpClearBtn').onclick = () => { state.panes[state.activePane].flow.buckets = {}; state.panes[state.activePane].flow.lastPocPrice = null; renderActiveOrderFlow(); };
    document.getElementById('fpTickMode').onchange = (e) => { state.tickMode = e.target.value; state.panes.forEach((p) => { p.flow.buckets = {}; p.flow.lastPocPrice = null; }); renderActiveOrderFlow(); };
    document.getElementById('tapeMinUsd').onchange = (e) => { state.tapeMinUsd = Number(e.target.value); renderActiveOrderFlow(); };

    const toggleMap = {
      togCoach: 'coach',
      togHtf: 'htf',
      togPdh: 'pdh',
      togLiq: 'liq',
      togVolProfile: 'volProfile',
      togTradeLines: 'tradeLines',
      togAbsorb: 'absorb',
      togStacked: 'stacked',
      togCvdDiv: 'cvdDiv',
      togTape: 'tape'
    };
    Object.entries(toggleMap).forEach(([id, key]) => {
      document.getElementById(id).onchange = (e) => {
        state.toggles[key] = e.target.checked; persistState();
        if (key === 'htf') refreshHtfTrends(state.panes[state.activePane].symbol);
        if (key === 'pdh' || key === 'liq' || key === 'volProfile' || key === 'tradeLines') state.panes.forEach((p) => { drawKeyLevelOverlays(p); updateSweepBadge(p); });
        renderActiveOrderFlow();
        updateSignalCoach();
      };
    });

    const setLev = (val) => {
      state.trade.leverage = Number(val);
      document.getElementById('levSlider').value = state.trade.leverage;
      document.getElementById('levLabel').textContent = `${state.trade.leverage}×`;
      document.querySelectorAll('.lev-preset').forEach((b) => b.classList.toggle('active', Number(b.dataset.lev) === state.trade.leverage));
      updateTradePreview();
    };
    document.getElementById('levSlider').oninput = (e) => setLev(e.target.value);
    document.querySelectorAll('.lev-preset').forEach((b) => b.onclick = () => setLev(b.dataset.lev));
    document.querySelectorAll('.bn-tab').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.bn-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active'); state.trade.orderType = btn.dataset.otype;
        document.getElementById('limitPriceRow').style.display = state.trade.orderType === 'limit' ? 'block' : 'none';
        if (state.trade.orderType === 'limit' && !document.getElementById('orderLimitPrice').value) document.getElementById('orderLimitPrice').value = state.panes[state.activePane].lastPrice || '';
        updateTradePreview();
      };
    });
    document.querySelectorAll('.bn-pct-btn').forEach((btn) => btn.onclick = () => { document.getElementById('orderSize').value = Math.max(1, (state.balance * Number(btn.dataset.pct))).toFixed(2); updateTradePreview(); });
    document.querySelectorAll('.bn-preset-btn').forEach((btn) => btn.onclick = () => { state.balance = Number(btn.dataset.bal); state.positions = []; state.openOrders = []; renderDock(); refreshAllTradeLines(); updateTradePreview(); persistState(); });
    ['orderSize', 'orderLimitPrice', 'orderTP', 'orderSL'].forEach((id) => document.getElementById(id).oninput = updateTradePreview);

    document.querySelectorAll('#tfGroup button').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('#tfGroup button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active'); const pane = state.panes[state.activePane]; pane.interval = btn.dataset.tf; loadPaneData(pane);
      };
    });
    document.getElementById('layoutSelect').onchange = (e) => {
      state.layout = Number(e.target.value);
      document.getElementById('chartsGrid').className = `charts-grid layout-${state.layout}`;
      state.panes.forEach((pane) => {
        if (pane.id < state.layout) { if (!pane.chart) initChart(pane); if (pane.bars.length === 0) loadPaneData(pane); else if (!pane.flow.ws) connectPaneAggTrade(pane); }
        else { closePaneSocket(pane); closePaneAggSocket(pane); }
      });
      if (state.mode !== 'scanner') setWorkspaceMode('scanner');
      else setTimeout(() => state.panes.forEach((p) => p.chart && p.chart.resize()), 50);
    };
    document.getElementById('indicatorSelect').onchange = (e) => { if (!e.target.value) return; const isMain = ['MA', 'EMA', 'BOLL', 'SAR'].includes(e.target.value); state.panes[state.activePane].chart.createIndicator(e.target.value, false, isMain ? { id: 'candle_pane' } : undefined); e.target.value = ''; };
    document.getElementById('clearIndicatorsBtn').onclick = () => state.panes[state.activePane].chart.removeIndicator();
    document.querySelectorAll('.drawbar button[data-tool]').forEach((b) => b.onclick = () => state.panes[state.activePane].chart.createOverlay(b.dataset.tool));
    document.getElementById('clearDrawingsBtn').onclick = () => { const p = state.panes[state.activePane]; p.chart.removeOverlay(); drawKeyLevelOverlays(p); };
    document.querySelectorAll('.tab').forEach((tab) => { tab.onclick = () => { document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active')); document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active')); tab.classList.add('active'); document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active'); }; });
    document.getElementById('buyBtn').onclick = () => placeOrder('LONG');
    document.getElementById('sellBtn').onclick = () => placeOrder('SHORT');
    document.getElementById('addAlertBtn').onclick = () => { const value = Number(document.getElementById('alertValue').value); if (!value) return; state.alerts.push({ symbol: state.panes[state.activePane].symbol, type: document.getElementById('alertType').value, value }); document.getElementById('alertValue').value = ''; renderAlerts(); persistState(); };
    document.getElementById('saveTgBtn').onclick = () => { state.telegram = { botToken: document.getElementById('tgToken').value.trim(), chatId: document.getElementById('tgChatId').value.trim() }; persistState(); };
    document.getElementById('testTgBtn').onclick = () => fireAlert('ApexChart Pro Test', 'Telegram & Windows Desktop alerts are connected.');
    window.addEventListener('resize', () => state.panes.forEach((p) => p.chart && p.chart.resize()));
  }

  // --- Boot ---
  async function boot() {
    await loadPersistentState();
    registerPositionOverlays();
    registerVolumeProfileOverlay();
    initChart(state.panes[0]);
    bindEvents();
    renderDock();
    renderAlerts();
    renderWatchlist();
    updateCountdownTimer();
    setInterval(updateCountdownTimer, 1000);
    await loadPaneData(state.panes[0]);
    await refreshHtfTrends(state.panes[0].symbol);
    state.htfTimer = setInterval(() => refreshHtfTrends(state.panes[state.activePane].symbol), 30000);
    await fetchWatchlistTickers();
    state.watchlistTimer = setInterval(fetchWatchlistTickers, 5000);
  }

  boot();
})();