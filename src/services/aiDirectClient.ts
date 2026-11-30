// Client-side Direct AI Analysis Engine with Multi-Strategy Evaluation
// Allows browser to call OpenAI or Google Gemini directly when backend is offline
// Strict temperature: 0, strategy scoring, and verification.

import { AnalysisResult, Timeframe } from '../types';
import {
  TRADING_STRATEGIES,
  StrategyEvaluation,
  ChartReadData,
  VerificationResult,
  getStrategyById,
  isCounterTrendSetup,
} from '../strategies';

function formatStrategiesForPrompt(): string {
  return TRADING_STRATEGIES.map((s) => `
STRATEGY_ID: "${s.id}"
NAME: "${s.name}" (${s.uzbekName})
DIRECTION: ${s.intendedDirection} | MIN_RR: ${s.minRR}
CHECKLIST:
${s.checklist.map((c, i) => `  ${i + 1}. ${c}`).join('\n')}
AVOID_CONDITIONS:
${s.avoidConditions.map((a, i) => `  - ${a}`).join('\n')}
`).join('\n────────────────────────────────────\n');
}

const DIRECT_SYSTEM_PROMPT = `You are TRADEIQ AI, an elite institutional quant trader and technical chart reader.
Analyze this high-resolution trading chart screenshot with COMPLETE OBJECTIVITY AND ZERO DIRECTIONAL BIAS.

MANDATORY EXECUTION STEPS:

STEP 1: FIRST DECIDE CANDLE COLORS & TREND DIRECTION FROM SWINGS:
- Carefully inspect the candlestick colors on this chart:
  * "upColor": State which color represents bullish/up candles (e.g. Green, White, Blue, Light Gray).
  * "downColor": State which color represents bearish/down candles (e.g. Red, Black, Dark Gray).
- Check the chart's own candle colors and swing structure BEFORE deciding direction:
  * Bullish trend = clear series of Higher Highs and Higher Lows.
  * Bearish trend = clear series of Lower Highs and Lower Lows.
  * Range = price oscillating between horizontal support and resistance.
  * Unclear = choppy or conflicting structure.
- Output "trendDirection": "Bullish", "Bearish", "Range", or "Unclear".

STEP 2: READ PRICE AXIS & STRUCTURAL LEVELS ACCURATELY:
- Read the numbers on the right vertical price axis. List the actual numbers you see in "visiblePriceAxis".
- Determine "lastVisiblePrice", min/max "visiblePriceRange", "lastSwingHigh", "lastSwingLow", "nearestSupport", and "nearestResistance".
- If the price scale is completely unreadable or missing, set "readable": false.

STEP 3: EVALUATE EVERY STRATEGY IMPARTIALLY (BOTH BUY & SELL EQUALLY):
- Evaluate the chart against each strategy's checklist with zero favoritism.
- For BUY setups: Must be supported by bullish structure, support defense, or confirmed bullish reversal.
- For SELL setups: Must be supported by bearish structure, resistance defense, or confirmed bearish reversal.
- "avoidApplies" should ONLY be true for extreme conditions: violent news spike, giant fakeout wick covering 5+ candles, or price in a choppy 50-candle sideways channel with no breakout. Normal pullbacks or healthy corrections are NOT avoid conditions.
- Set direction to "BUY" or "SELL" for each strategy based on its analysis.

STEP 4: PROPOSE EXACT TRADE LEVELS:
- For a BUY trade:
  * Stop Loss MUST be strictly below entry (stopLoss < entry), placed below the nearest swing low / support.
  * Take Profit 1 = entry + 2R, Take Profit 2 = entry + 3R (where R = entry - stopLoss).
- For a SELL trade:
  * Stop Loss MUST be strictly above entry (stopLoss > entry), placed above the nearest swing high / resistance.
  * Take Profit 1 = entry - 2R, Take Profit 2 = entry - 3R (where R = stopLoss - entry).

STRATEGIES TO EVALUATE:
${formatStrategiesForPrompt()}

OUTPUT JSON FORMAT (STRICT):
{
  "chartRead": {
    "readable": true,
    "symbol": "<detected symbol>",
    "timeframe": "<detected timeframe>",
    "upColor": "<e.g. Green or White>",
    "downColor": "<e.g. Red or Black>",
    "visiblePriceAxis": [100.0, 105.0, 110.0],
    "lastVisiblePrice": 105.0,
    "visiblePriceRange": { "min": 98.0, "max": 112.0 },
    "trendDirection": "Bullish or Bearish or Range",
    "lastSwingHigh": 110.0,
    "lastSwingLow": 100.0,
    "nearestSupport": 102.0,
    "nearestResistance": 108.0,
    "approxCandleRange": 1.5,
    "indicatorsDetected": { "ema": "<detected>", "rsi": "<detected>", "volume": "<detected>" }
  },
  "strategyScores": [
    {
      "strategyId": "trend_pullback",
      "conditionsMet": ["<condition 1>", "<condition 2>"],
      "conditionsNotMet": ["<condition>"],
      "score": 85,
      "direction": "BUY or SELL",
      "avoidApplies": false,
      "avoidReason": "",
      "reason": "<reasoning>"
    }
  ],
  "proposedTrade": {
    "entry": 105.0,
    "stopLoss": 103.0,
    "takeProfit1": 109.0,
    "takeProfit2": 111.0,
    "entryType": "MARKET",
    "waitFor": "105.0 darajasida kirish"
  },
  "activeTrade": null
}`;

export async function runDirectAIAnalysis(
  dataUrl: string,
  symbolHint: string,
  timeframeHint: string,
  notes?: string,
  apiKey?: string,
  selectedStrategyId?: string
): Promise<AnalysisResult> {
  const key = apiKey || '';
  if (!key) {
    throw new Error("AI API kaliti topilmadi. Sozlamalar sahifasiga kirib OpenAI yoki Gemini kalitingizni kiriting.");
  }

  const isOpenAI = key.startsWith('sk-');
  let rawJson: any;

  if (isOpenAI) {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        response_format: { type: 'json_object' },
        temperature: 0,
        messages: [
          { role: 'system', content: DIRECT_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: { url: dataUrl, detail: 'high' },
              },
              {
                type: 'text',
                text: `Analyze this trading chart screenshot. Symbol: ${symbolHint}, Timeframe: ${timeframeHint}. ${notes ? `Notes: ${notes}` : ''}`,
              },
            ],
          },
        ],
        max_tokens: 2200,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`OpenAI xizmati xatolik qaytardi (${response.status}): ${errText}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("OpenAI bo'sh javob qaytardi.");
    rawJson = JSON.parse(content);
  } else {
    // Google Gemini Direct Vision Call
    const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const mimeType = dataUrl.includes(';') ? dataUrl.split(';')[0].replace('data:', '') : 'image/jpeg';

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: `${DIRECT_SYSTEM_PROMPT}\nAnalyze this trading chart. Symbol: ${symbolHint}, Timeframe: ${timeframeHint}. ${notes ? `Notes: ${notes}` : ''}` },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          response_mime_type: 'application/json',
          temperature: 0,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Gemini xizmati xatolik qaytardi (${response.status}): ${errText}`);
    }

    const data = await response.json();
    const candidateText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) throw new Error("Gemini bo'sh javob qaytardi.");
    rawJson = JSON.parse(candidateText);
  }

  // Parse Chart Read
  const cr = rawJson.chartRead || {};
  const chartReadData: ChartReadData = {
    symbol: cr.symbol || symbolHint || 'BTC/USDT',
    timeframe: cr.timeframe || timeframeHint || '1h',
    readable: cr.readable !== false,
    visiblePriceAxis: Array.isArray(cr.visiblePriceAxis) ? cr.visiblePriceAxis.map(Number) : [],
    lastVisiblePrice: Number(cr.lastVisiblePrice || 0),
    visiblePriceRange: {
      min: Number(cr.visiblePriceRange?.min || 0),
      max: Number(cr.visiblePriceRange?.max || 0),
    },
    trendDirection: cr.trendDirection || 'Unclear',
    upColor: cr.upColor || undefined,
    downColor: cr.downColor || undefined,
    lastSwingHigh: Number(cr.lastSwingHigh || 0),
    lastSwingLow: Number(cr.lastSwingLow || 0),
    nearestSupport: Number(cr.nearestSupport || 0),
    nearestResistance: Number(cr.nearestResistance || 0),
    approxCandleRange: Number(cr.approxCandleRange || 10),
    indicatorsDetected: cr.indicatorsDetected || {},
  };

  const trend = chartReadData.trendDirection;
  const isStrongTrend = trend === 'Bullish' || trend === 'Bearish';

  // Parse Strategy Scores with Trend Bonus & Counter-Trend Penalty
  const rawScores: any[] = Array.isArray(rawJson.strategyScores) ? rawJson.strategyScores : [];
  const allStrategyScores: StrategyEvaluation[] = TRADING_STRATEGIES.map((strat) => {
    const found = rawScores.find((r) => r.strategyId === strat.id || r.strategyName?.toLowerCase() === strat.name.toLowerCase());
    let score = found ? Math.min(100, Math.max(0, Number(found.score || 0))) : 30;
    let direction: 'BUY' | 'SELL' | 'none' = (found && ['BUY', 'SELL', 'none'].includes(found.direction))
      ? found.direction
      : 'none';
    let avoidApplies = found ? Boolean(found.avoidApplies) : false;
    let reason = found?.reason || `${strat.name} tahlili`;

    // Strategy intended direction enforcement
    if (strat.intendedDirection === 'BUY' && direction !== 'none') direction = 'BUY';
    if (strat.intendedDirection === 'SELL' && direction !== 'none') direction = 'SELL';

    const isCounter = isCounterTrendSetup(strat.id, direction, trend);

    // Apply Trend Bonus & Counter-Trend Penalty in strong trends
    if (isStrongTrend && direction !== 'none') {
      const isTrendFollower = ['trend_pullback', 'breakout_retest', 'momentum_expansion'].includes(strat.id);
      const alignsWithTrend = (trend === 'Bullish' && direction === 'BUY') || (trend === 'Bearish' && direction === 'SELL');

      if (isTrendFollower && alignsWithTrend && score >= 50) {
        score = Math.min(100, score + 10);
        reason += ` (+10 trend bonusi: ${trend} trendga mos)`;
      } else if (isCounter) {
        const hasKeyStructure = (direction === 'BUY' && chartReadData.nearestSupport > 0) ||
                                (direction === 'SELL' && chartReadData.nearestResistance > 0);
        if (!hasKeyStructure) {
          score = Math.max(0, score - 15);
          reason += ` (-15 trendga qarshi jarima: kuchli ${trend} trendga zid va kalit daraja yo'q)`;
        } else {
          score = Math.max(0, score - 5);
          reason += ` (Trendga qarshi: ${trend} trendga zid, daraja bor)`;
        }
      }
    }

    return {
      strategyId: strat.id,
      strategyName: strat.uzbekName || strat.name,
      conditionsMet: found && Array.isArray(found.conditionsMet) ? found.conditionsMet : [],
      conditionsNotMet: found && Array.isArray(found.conditionsNotMet) ? found.conditionsNotMet : (found ? [] : strat.checklist),
      conditionsTotal: strat.checklist.length,
      score,
      direction,
      avoidApplies,
      avoidReason: found?.avoidReason || '',
      reason,
      isCounterTrend: isCounter,
    };
  });

  allStrategyScores.sort((a, b) => b.score - a.score);

  let chosenStrategy: StrategyEvaluation | undefined =
    selectedStrategyId && selectedStrategyId !== 'auto'
      ? allStrategyScores.find((s) => s.strategyId === selectedStrategyId)
      : allStrategyScores[0];

  let signal: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';
  let waitFor: string | undefined;

  if (!chartReadData.readable) {
    signal = 'WAIT';
    waitFor = "Grafik narx shkalasi (Y-o'qi) aniq ko'rinmadi. Qaytadan yuklang.";
  } else if (!chosenStrategy || chosenStrategy.score < 55 || chosenStrategy.direction === 'none') {
    signal = 'WAIT';
    waitFor = !chosenStrategy
      ? "Strategiya topilmadi."
      : chosenStrategy.direction === 'none'
        ? "AI yo'nalish aniqlay olmadi. Boshqa taymfreymni sinab ko'ring."
        : `Eng yuqori strategiya balli ${chosenStrategy.score} (kamida 55 kerak). Tasdiq kutilmoqda.`;
  } else {
    // Check disagreement
    const second = allStrategyScores.find(
      (s) => s.strategyId !== chosenStrategy!.strategyId && (s.direction === 'BUY' || s.direction === 'SELL') && !s.avoidApplies
    );
    if (second && second.direction !== chosenStrategy.direction && Math.abs(chosenStrategy.score - second.score) <= 5 && second.score >= 70) {
      signal = 'WAIT';
      waitFor = `Strategiyalar kelishmayapti: "${chosenStrategy.strategyName}" va "${second.strategyName}" bir-biriga zid.`;
    } else {
      signal = chosenStrategy.direction;
    }
  }

  const pt = rawJson.proposedTrade || {};
  let entry = Number(pt.entry || chartReadData.lastVisiblePrice || 0);
  let stopLoss = Number(pt.stopLoss || 0);

  if (entry <= 0 && chartReadData.lastVisiblePrice > 0) {
    entry = chartReadData.lastVisiblePrice;
  }

  let takeProfit1 = 0;
  let takeProfit2 = 0;
  let riskRewardRatio = 2.0;

  if (signal !== 'WAIT' && entry > 0) {
    if (signal === 'BUY') {
      if (stopLoss <= 0 || stopLoss >= entry) {
        if (chartReadData.lastSwingLow > 0 && chartReadData.lastSwingLow < entry) {
          stopLoss = chartReadData.lastSwingLow;
        } else {
          const slDist = chartReadData.approxCandleRange > 0 ? chartReadData.approxCandleRange * 1.5 : entry * 0.01;
          stopLoss = Number((entry - slDist).toFixed(5));
        }
      }
      const R = entry - stopLoss;
      if (R > 0) {
        takeProfit1 = Number((entry + 2 * R).toFixed(5));
        takeProfit2 = Number((entry + 3 * R).toFixed(5));

        if (chartReadData.nearestResistance > entry && chartReadData.nearestResistance < takeProfit1) {
          waitFor = `⚠️ Diqqat: eng yaqin qarshilik darajasi ${chartReadData.nearestResistance} — TP1 (${takeProfit1}) ga yetmasdan turibdi. Ehtiyot bo'ling.`;
        }

        const minRange = chartReadData.visiblePriceRange.min;
        const maxRange = chartReadData.visiblePriceRange.max;
        if (minRange > 0 && maxRange > minRange) {
          const span = maxRange - minRange;
          if (takeProfit1 > maxRange + 0.50 * span) {
            signal = 'WAIT';
            waitFor = `Stop-loss juda keng bo'lgani sababli TP1 (1:2 = ${takeProfit1}) grafik shkalasidan (+50%) tashqariga chiqib ketdi.`;
          }
        }
      }
    } else if (signal === 'SELL') {
      if (stopLoss <= 0 || stopLoss <= entry) {
        if (chartReadData.lastSwingHigh > 0 && chartReadData.lastSwingHigh > entry) {
          stopLoss = chartReadData.lastSwingHigh;
        } else {
          const slDist = chartReadData.approxCandleRange > 0 ? chartReadData.approxCandleRange * 1.5 : entry * 0.01;
          stopLoss = Number((entry + slDist).toFixed(5));
        }
      }
      const R = stopLoss - entry;
      if (R > 0) {
        takeProfit1 = Number((entry - 2 * R).toFixed(5));
        takeProfit2 = Number((entry - 3 * R).toFixed(5));

        if (chartReadData.nearestSupport > 0 && chartReadData.nearestSupport < entry && chartReadData.nearestSupport > takeProfit1) {
          waitFor = `⚠️ Diqqat: eng yaqin qo'llab-quvvatlash darajasi ${chartReadData.nearestSupport} — TP1 (${takeProfit1}) ga yetmasdan turibdi. Ehtiyot bo'ling.`;
        }

        const minRange = chartReadData.visiblePriceRange.min;
        const maxRange = chartReadData.visiblePriceRange.max;
        if (minRange > 0 && maxRange > minRange) {
          const span = maxRange - minRange;
          if (takeProfit1 < minRange - 0.50 * span) {
            signal = 'WAIT';
            waitFor = `Stop-loss juda keng bo'lgani sababli TP1 (1:2 = ${takeProfit1}) grafik shkalasidan (-50%) tashqariga chiqib ketdi.`;
          }
        }
      }
    }

    if (entry > 0 && stopLoss > 0 && signal !== 'WAIT') {
      const risk = Math.abs(entry - stopLoss);
      if (risk > 0) {
        const reward1 = Math.abs(takeProfit1 - entry);
        const rr1 = Number((reward1 / risk).toFixed(2));
        riskRewardRatio = rr1 >= 1.98 ? rr1 : 2.0;
      }
    }
  }

  let entryType: 'Bozor narxi (Market)' | 'Limit kirish (Pullback)' = 'Bozor narxi (Market)';
  const candleRange = chartReadData.approxCandleRange > 0 ? chartReadData.approxCandleRange : 10;
  if (entry > 0 && chartReadData.lastVisiblePrice > 0 && Math.abs(entry - chartReadData.lastVisiblePrice) > 0.5 * candleRange) {
    entryType = 'Limit kirish (Pullback)';
    if (signal !== 'WAIT' && !waitFor) {
      waitFor = `Limit kirish: ${entry} darajasida qaytish kutilmoqda`;
    }
  }

  const verification: VerificationResult = {
    approved: signal !== 'WAIT',
    problems: signal === 'WAIT' ? [waitFor || 'Strategiya shartlari bajarilmadi'] : [],
    calibrationCheck: "Direct AI tahlili",
  };

  const confidenceScore = chosenStrategy ? chosenStrategy.score : 50;

  const isCounterTrend = chosenStrategy
    ? isCounterTrendSetup(chosenStrategy.strategyId, signal, chartReadData.trendDirection)
    : false;

  const marketDirection =
    chartReadData.trendDirection === 'Bullish'
      ? 'Bullish'
      : chartReadData.trendDirection === 'Bearish'
        ? 'Bearish'
        : 'Neutral';

  const debugInfo = {
    promptVersion: 'v2.2_balanced_bidirectional',
    trendRead: chartReadData.trendDirection,
    upColor: chartReadData.upColor,
    downColor: chartReadData.downColor,
    lastPrice: chartReadData.lastVisiblePrice,
    priceRange: chartReadData.visiblePriceRange,
    allStrategies: allStrategyScores.map((s) => ({
      id: s.strategyId,
      name: s.strategyName,
      score: s.score,
      direction: s.direction,
      avoidApplies: s.avoidApplies,
      isCounterTrend: s.isCounterTrend,
    })),
    chosenStrategyId: chosenStrategy?.strategyId,
    finalTrade: { entry, stopLoss, takeProfit1, takeProfit2, rr1: riskRewardRatio, rr2: 3.0 },
  };

  return {
    id: `analysis-${Date.now()}`,
    symbol: chartReadData.symbol,
    timeframe: chartReadData.timeframe as Timeframe,
    createdAt: new Date().toISOString(),
    chartImageUrl: dataUrl,
    chartContext: chosenStrategy?.reason || `${chartReadData.symbol} (${chartReadData.timeframe}) ko'p strategiyali tahlil yakunlandi.`,
    marketDirection,
    scenarioType: signal === 'BUY' ? 'Buy Setup' : signal === 'SELL' ? 'Sell Setup' : 'No Setup',
    signal,
    isCounterTrend,
    debugInfo,
    waitFor: waitFor || `${entry} darajasida kirish`,
    entryZone: { min: entry, max: entry, optimal: entry },
    stopLoss,
    takeProfit1,
    takeProfit2,
    riskRewardRatio,
    confidenceScore,
    confidenceExplanation: `${chosenStrategy?.strategyName || 'Avto'} strategiyasi (${confidenceScore}%) va 1:2 (TP1) / 1:3 (TP2) R:R asosida hisoblandi.`,
    marketStructure: `${chartReadData.trendDirection} bozor tuzilmasi`,
    supportLevels: chartReadData.nearestSupport > 0 ? [chartReadData.nearestSupport] : [],
    resistanceLevels: chartReadData.nearestResistance > 0 ? [chartReadData.nearestResistance] : [],
    liquidityAnalysis: `Asosiy maqsad ${takeProfit1} darajasidagi likvidlik hovuzidir`,
    trendAnalysis: `${chartReadData.trendDirection} trend dinamikasi`,
    technicalIndicators: {
      rsi: { value: null, signal: 'Neutral', calculated: false },
      macd: { histogram: 'Neutral', trend: 'Neutral', calculated: false },
      emas: { ema20: null, ema50: null, ema200: null, alignment: 'Mixed', calculated: false },
    },
    invalidationCriteria: `Agar narx ${stopLoss} darajasini buzsa, bekor bo'ladi`,
    analysisReasons: [chosenStrategy?.reason || "Strategiya tahlili"],
    chosenStrategy,
    allStrategyScores,
    chartReadData,
    verification,
    entryType,
    activeTradeAdvice: rawJson.activeTrade || null,
  };
}

export async function runDirectAIChat(
  question: string,
  analysisContext?: AnalysisResult | null,
  apiKey?: string,
  chartImageUrl?: string,
  history?: Array<{ role: 'user' | 'ai'; text?: string }>
): Promise<string> {
  const key = apiKey || '';
  if (!key) {
    return "AI API kaliti topilmadi. Iltimos, Sozlamalar sahifasida OpenAI kalitingizni kiriting.";
  }

  const systemPrompt = `Siz TRADEIQ AI yordamchisisiz — professional texnik tahlilchi va treyding bo'yicha maslahatchisiz.
Foydalanuvchi yuklangan grafik va undagi bozor holati, shamlar, indikatorlar yoki savdo rejasi bo'yicha savol bermoqda.

QOIDALAR:
1. O'zbek tilida aniq, ixcham, professional va do'stona javob bering.
2. Tahlilda hisoblangan darajalar (Kirish, Stop-Loss, TP1 (1:2), TP2 (1:3)) va strategiya xulosalariga qat'iy asoslaning. Ular faqat yangi skrinshot yuklanganda o'zgaradi.
3. Agar foydalanuvchi "Nega kutish?", "Qayerda kirish kerak?", "Trend qanday?", "RSI nima deyapti?" kabi savollar bersa, sabablarini tahlildagi ma'lumotlar va grafikdagi shamlar bilan tushuntiring.
4. Ortiqcha cho'ziq gaplarsiz, to'g'ridan-to'g'ri mohiyatga o'ting.

Tahlil konteksti:
${analysisContext ? JSON.stringify(analysisContext) : 'Umumiy grafik'}`;

  try {
    if (key.startsWith('sk-')) {
      const messages: any[] = [{ role: 'system', content: systemPrompt }];

      // Include previous conversation history
      if (Array.isArray(history) && history.length > 0) {
        for (const h of history.slice(-6)) {
          if (h.text) {
            messages.push({
              role: h.role === 'ai' ? 'assistant' : 'user',
              content: h.text,
            });
          }
        }
      }

      // Current turn with vision if image is present
      const userContent: any[] = [];
      const img = chartImageUrl || analysisContext?.chartImageUrl;
      if (img && img.startsWith('data:')) {
        userContent.push({
          type: 'image_url',
          image_url: { url: img, detail: 'high' },
        });
      }
      userContent.push({ type: 'text', text: question });

      messages.push({ role: 'user', content: userContent });

      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          messages,
          temperature: 0.3,
          max_tokens: 750,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        return json.choices?.[0]?.message?.content || "Javob olib bo'lmadi.";
      } else {
        const errText = await res.text();
        console.warn('OpenAI Direct Chat error:', errText);
      }
    } else {
      // Gemini fallback if key is not OpenAI
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`;
      const img = chartImageUrl || analysisContext?.chartImageUrl;
      const parts: any[] = [
        {
          text: `${systemPrompt}\n\nFoydalanuvchi savoli: ${question}`,
        },
      ];
      if (img && img.startsWith('data:')) {
        const base64Data = img.includes(',') ? img.split(',')[1] : img;
        const mimeType = img.includes(';') ? img.split(';')[0].replace('data:', '') : 'image/jpeg';
        parts.push({
          inline_data: {
            mime_type: mimeType,
            data: base64Data,
          },
        });
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 600 },
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return text;
      }
    }
  } catch (err: any) {
    console.warn('Direct AI chat fallback failed:', err);
    return `Savolga javob berishda xatolik: ${err.message}`;
  }
  return "OpenAI orqali javob olib bo'lmadi. API kalitingiz to'g'riligini tekshiring.";
}
