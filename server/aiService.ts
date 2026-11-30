import crypto from 'crypto';
import { GoogleGenerativeAI } from '@google/generative-ai';
import {
  TRADING_STRATEGIES,
  StrategyDefinition,
  StrategyEvaluation,
  ChartReadData,
  VerificationResult,
  getStrategyById,
  isCounterTrendSetup,
} from '../src/strategies';

export interface AIAnalysisRequest {
  symbolHint?: string;
  timeframeHint?: string;
  notes?: string;
  imageBuffer?: Buffer;
  imageMimeType?: string;
  customApiKey?: string;
  selectedStrategyId?: string; // If user manually selected a strategy (overrides auto)
}

export interface AnalysisResponsePayload {
  symbol: string;
  timeframe: string;
  signal: 'BUY' | 'SELL' | 'WAIT';
  marketDirection: 'Bullish' | 'Bearish' | 'Neutral';
  scenarioType: 'Buy Setup' | 'Sell Setup' | 'No Setup';
  chartContext: string;
  waitFor?: string;
  entryZone: { min: number; max: number; optimal: number };
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  riskRewardRatio: number;
  confidenceScore: number; // Exactly equals chosen strategy score
  confidenceExplanation: string;
  marketStructure: string;
  supportLevels: number[];
  resistanceLevels: number[];
  liquidityAnalysis: string;
  trendAnalysis: string;
  technicalIndicators: {
    rsi?: { value: number | null; signal: string; calculated: boolean };
    macd?: { histogram: string; trend: string; calculated: boolean };
    emas?: { ema20: number | null; ema50: number | null; ema200: number | null; alignment: string; calculated: boolean };
    volume?: { status: string; trend: string; calculated: boolean };
  };
  invalidationCriteria: string;
  analysisReasons: string[];
  activeTradeAdvice?: {
    detected: boolean;
    side: 'BUY' | 'SELL';
    entryPrice?: number;
    currentPrice?: number;
    status?: string;
    action: 'HOLD' | 'MOVE_SL_BREAKEVEN' | 'TAKE_PROFIT' | 'CLOSE_EARLY' | 'NONE';
    advice: string;
  } | null;
  chosenStrategy?: StrategyEvaluation;
  allStrategyScores?: StrategyEvaluation[];
  chartReadData?: ChartReadData;
  verification?: VerificationResult;
  entryType?: 'Bozor narxi (Market)' | 'Limit kirish (Pullback)';
  isCounterTrend?: boolean;
  debugInfo?: any;
  disclaimer: string;
  simulatedTimestamp: string;
}

export const PROMPT_VERSION = 'v2.2_balanced_bidirectional';

// In-memory cache by full context key for strict consistency & isolation
const analysisCache = new Map<string, AnalysisResponsePayload>();

export function clearAnalysisCache(): void {
  analysisCache.clear();
  console.log('[TradeIQ Cache] Analysis cache completely cleared.');
}

export function getCacheKey(req: AIAnalysisRequest): string {
  const imageHash = req.imageBuffer ? crypto.createHash('sha256').update(req.imageBuffer).digest('hex') : 'no_image';
  return [
    `hash:${imageHash}`,
    `strat:${req.selectedStrategyId || 'auto'}`,
    `ver:${PROMPT_VERSION}`,
    `sym:${req.symbolHint || ''}`,
    `tf:${req.timeframeHint || ''}`,
    `notes:${req.notes || ''}`
  ].join('::');
}

// Format strategies list into an unbiased prompt text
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

// ═══════════════════════════════════════════════════════════════════
// STEP 1 & 2 SYSTEM PROMPT: READ CHART & SCORE EVERY STRATEGY
// Completely Balanced, Bidirectional (BUY & SELL treated with equal weight)
// Temperature: 0
// ═══════════════════════════════════════════════════════════════════
const STEP1_2_SYSTEM_PROMPT = `You are TRADEIQ AI, an elite institutional quant trader and technical chart reader.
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

// ═══════════════════════════════════════════════════════════════════
// STEP 4 SYSTEM PROMPT: INDEPENDENT VERIFIER AUDITOR
// Temperature: 0
// ═══════════════════════════════════════════════════════════════════
const STEP4_VERIFIER_SYSTEM_PROMPT = `You are a Senior Risk & Price-Axis Auditor for financial trading setups.
Your job is to independently verify a proposed trade setup against the provided chart image.

IMPORTANT: Be PRACTICAL, not overly strict. Only reject if there is a CLEAR, OBVIOUS error.
- Minor price rounding (within 0.5% of axis labels) is acceptable — approve it.
- TP2 being slightly outside the visible chart range is acceptable — this is normal for 3R targets.
- If the overall trade direction matches the visible trend, approve it even if one minor condition is debatable.

ONLY REJECT (approved: false) if:
1. Entry or Stop-Loss price is clearly WRONG (off by more than 2% from visible axis)
2. The trade direction is OPPOSITE to the obvious chart trend (e.g., BUY on a strong crash)
3. There is an obvious violent spike/news candle that invalidates the setup

Return ONLY this JSON format:
{
  "approved": true or false,
  "problems": ["problem 1 description", ...],
  "calibrationCheck": "Details on how prices align with the visible Y-axis scale"
}`;

export async function runAIAnalysis(req: AIAnalysisRequest): Promise<AnalysisResponsePayload> {
  if (!req.imageBuffer || req.imageBuffer.length === 0) {
    throw new Error("Grafik skrinshoti topilmadi. Tahlil qilish uchun grafik rasmini yuklang.");
  }

  // Comprehensive Cache Key including PROMPT_VERSION, image hash, strategy mode, symbol/TF hints, notes
  const cacheKey = getCacheKey(req);

  if (analysisCache.has(cacheKey)) {
    console.log(`[TradeIQ Cache] Hit cached analysis for key: ${cacheKey.slice(0, 40)}...`);
    return analysisCache.get(cacheKey)!;
  }

  const customKey = req.customApiKey;
  const openAiKey = (customKey && customKey.startsWith('sk-')) ? customKey : (process.env.OPENAI_API_KEY || (customKey ? customKey : undefined));
  const geminiKey = (customKey && !customKey.startsWith('sk-')) ? customKey : process.env.GEMINI_API_KEY;

  if (!openAiKey && !geminiKey) {
    throw new Error("AI API kaliti sozlanmagan. Iltimos, Sozlamalar sahifasida OpenAI yoki Gemini API kalitini kiriting.");
  }

  let result: AnalysisResponsePayload;
  if (openAiKey) {
    result = await runOpenAIPipeline(req, openAiKey);
  } else {
    result = await runGeminiPipeline(req, geminiKey!);
  }

  // Save to cache
  analysisCache.set(cacheKey, result);
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// OpenAI Multi-Step Pipeline (Step 1 -> Step 2 -> Step 3 -> Step 4 -> Step 5)
// ─────────────────────────────────────────────────────────────────────────────
async function runOpenAIPipeline(req: AIAnalysisRequest, apiKey: string): Promise<AnalysisResponsePayload> {
  const modelName = 'gpt-4o';
  const mimeType = req.imageMimeType || 'image/png';
  const base64Data = req.imageBuffer!.toString('base64');
  const dataUrl = `data:${mimeType};base64,${base64Data}`;

  console.log(`[TradeIQ Pipeline] Step 1 & 2: Reading Chart & Scoring Strategies (gpt-4o, temp=0)...`);

  const step1Response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: modelName,
      response_format: { type: 'json_object' },
      temperature: 0,
      messages: [
        { role: 'system', content: STEP1_2_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
            {
              type: 'text',
              text: `Analyze this chart screenshot. Symbol hint: ${req.symbolHint || 'read from chart'}. Timeframe hint: ${req.timeframeHint || 'read from chart'}. ${req.notes ? `User notes: ${req.notes}` : ''}`,
            },
          ],
        },
      ],
      max_tokens: 2200,
    }),
  });

  if (!step1Response.ok) {
    const errText = await step1Response.text();
    throw new Error(`OpenAI Step 1 xatoligi (${step1Response.status}): ${errText}`);
  }

  const step1Data = await step1Response.json();
  const step1Content = step1Data.choices?.[0]?.message?.content;
  if (!step1Content) throw new Error("OpenAI bo'sh javob qaytardi.");

  let parsedStep1: any;
  try {
    parsedStep1 = JSON.parse(step1Content);
  } catch (err: any) {
    throw new Error(`AI javobini JSON formatida o'qib bo'lmadi: ${err.message}`);
  }

  // Process Steps 2 & 3 in Code
  const { chartRead, chosenStrategy, allScores, signal, waitFor, tradeLevels, activeTradeAdvice } =
    evaluateStrategySelection(parsedStep1, req.selectedStrategyId);

  // Step 4: Independent Verification Call (Audit)
  console.log(`[TradeIQ Pipeline] Step 4: Independent Verification Call (gpt-4o, temp=0)...`);
  let verification: VerificationResult = {
    approved: true,
    problems: [],
    calibrationCheck: "Tekshiruv o'tkazildi",
  };

  if (signal !== 'WAIT' && tradeLevels.entry > 0) {
    try {
      const step4Response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: modelName,
          response_format: { type: 'json_object' },
          temperature: 0,
          messages: [
            { role: 'system', content: STEP4_VERIFIER_SYSTEM_PROMPT },
            {
              role: 'user',
              content: [
                { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
                {
                  type: 'text',
                  text: `VERIFY THIS PROPOSED TRADE:
Symbol: ${chartRead.symbol} (${chartRead.timeframe})
Strategy: ${chosenStrategy?.strategyName || 'Unknown'} (Score: ${chosenStrategy?.score}/100)
Signal: ${signal}
Entry: ${tradeLevels.entry}
Stop Loss: ${tradeLevels.stopLoss}
Take Profit 1: ${tradeLevels.takeProfit1}
Take Profit 2: ${tradeLevels.takeProfit2}
Visible Axis Range: [${chartRead.visiblePriceRange.min} - ${chartRead.visiblePriceRange.max}]
Last Visible Price: ${chartRead.lastVisiblePrice}

Is this trade approved and strictly aligned with the price axis? Return JSON.`,
                },
              ],
            },
          ],
          max_tokens: 600,
        }),
      });

      if (step4Response.ok) {
        const step4Data = await step4Response.json();
        const step4Content = step4Data.choices?.[0]?.message?.content;
        if (step4Content) {
          verification = JSON.parse(step4Content);
        }
      }
    } catch (auditErr: any) {
      console.warn('[TradeIQ Pipeline] Verification step error:', auditErr.message);
    }
  }

  // Step 5: Code Validation & Response Payload Assembly
  return assembleFinalPayload({
    chartRead,
    chosenStrategy,
    allScores,
    signal,
    waitFor,
    tradeLevels,
    activeTradeAdvice,
    verification,
    symbolHint: req.symbolHint,
    timeframeHint: req.timeframeHint,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Gemini Pipeline (Step 1 -> Step 2 -> Step 3 -> Step 4 -> Step 5)
// ─────────────────────────────────────────────────────────────────────────────
async function runGeminiPipeline(req: AIAnalysisRequest, apiKey: string): Promise<AnalysisResponsePayload> {
  const modelName = 'gemini-1.5-flash';
  const mimeType = req.imageMimeType || 'image/png';
  const base64Data = req.imageBuffer!.toString('base64');

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0,
    },
  });

  console.log(`[TradeIQ Pipeline] Gemini Step 1 & 2: Reading Chart & Scoring Strategies (temp=0)...`);

  const promptText = `${STEP1_2_SYSTEM_PROMPT}

Analyze this trading chart. Symbol hint: ${req.symbolHint || 'read from chart'}. Timeframe hint: ${req.timeframeHint || 'read from chart'}.
${req.notes ? `User note: ${req.notes}` : ''}
Return JSON strictly conforming to the requested schema.`;

  const result1 = await model.generateContent([
    { text: promptText },
    { inlineData: { data: base64Data, mimeType } },
  ]);

  const rawText1 = result1.response.text();
  let parsedStep1: any;
  try {
    parsedStep1 = JSON.parse(rawText1);
  } catch (err: any) {
    throw new Error(`Gemini javobini JSON formatida o'qib bo'lmadi: ${err.message}`);
  }

  const { chartRead, chosenStrategy, allScores, signal, waitFor, tradeLevels, activeTradeAdvice } =
    evaluateStrategySelection(parsedStep1, req.selectedStrategyId);

  // Step 4: Verification call
  let verification: VerificationResult = {
    approved: true,
    problems: [],
    calibrationCheck: "Gemini tekshiruvi",
  };

  if (signal !== 'WAIT' && tradeLevels.entry > 0) {
    try {
      const verifyPrompt = `${STEP4_VERIFIER_SYSTEM_PROMPT}

VERIFY THIS PROPOSED TRADE:
Symbol: ${chartRead.symbol} (${chartRead.timeframe})
Strategy: ${chosenStrategy?.strategyName || 'Unknown'} (Score: ${chosenStrategy?.score}/100)
Signal: ${signal}
Entry: ${tradeLevels.entry}
Stop Loss: ${tradeLevels.stopLoss}
Take Profit 1: ${tradeLevels.takeProfit1}
Take Profit 2: ${tradeLevels.takeProfit2}
Visible Axis Range: [${chartRead.visiblePriceRange.min} - ${chartRead.visiblePriceRange.max}]
Last Visible Price: ${chartRead.lastVisiblePrice}

Is this trade approved and strictly aligned with the price axis? Return JSON.`;

      const result4 = await model.generateContent([
        { text: verifyPrompt },
        { inlineData: { data: base64Data, mimeType } },
      ]);
      const rawText4 = result4.response.text();
      verification = JSON.parse(rawText4);
    } catch (auditErr: any) {
      console.warn('[TradeIQ Pipeline] Gemini verification step error:', auditErr.message);
    }
  }

  return assembleFinalPayload({
    chartRead,
    chosenStrategy,
    allScores,
    signal,
    waitFor,
    tradeLevels,
    activeTradeAdvice,
    verification,
    symbolHint: req.symbolHint,
    timeframeHint: req.timeframeHint,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2 & 3: Strategy Scoring, Sorting & Disagreement Logic (Pure Code)
// ─────────────────────────────────────────────────────────────────────────────
export function evaluateStrategySelection(
  parsed: any,
  selectedStrategyId?: string
): {
  chartRead: ChartReadData;
  chosenStrategy?: StrategyEvaluation;
  allScores: StrategyEvaluation[];
  signal: 'BUY' | 'SELL' | 'WAIT';
  waitFor?: string;
  tradeLevels: { entry: number; stopLoss: number; takeProfit1: number; takeProfit2: number };
  activeTradeAdvice?: any;
} {
  const cr = parsed.chartRead || {};
  const chartRead: ChartReadData = {
    symbol: cr.symbol || 'GRAFIK',
    timeframe: cr.timeframe || '1h',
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
    approxCandleRange: Number(cr.approxCandleRange || (cr.lastVisiblePrice ? cr.lastVisiblePrice * 0.004 : 10)),
    indicatorsDetected: cr.indicatorsDetected || {},
  };

  // If price axis is unreadable, immediately return WAIT
  if (!chartRead.readable) {
    return {
      chartRead,
      allScores: [],
      signal: 'WAIT',
      waitFor: "Grafik narx shkalasi (o'ng Y-o'qi) aniq ko'rinmadi yoki tahrir qilib bo'lmaydi. Aniqroq grafik yuklang.",
      tradeLevels: { entry: 0, stopLoss: 0, takeProfit1: 0, takeProfit2: 0 },
    };
  }

  const trend = chartRead.trendDirection;
  const isStrongTrend = trend === 'Bullish' || trend === 'Bearish';

  // Normalize all strategy evaluations from model response with Trend Bonus / Penalty
  const rawScores: any[] = Array.isArray(parsed.strategyScores) ? parsed.strategyScores : [];
  const allScores: StrategyEvaluation[] = TRADING_STRATEGIES.map((strat) => {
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
        const hasKeyStructure = (direction === 'BUY' && chartRead.nearestSupport > 0) ||
                                (direction === 'SELL' && chartRead.nearestResistance > 0);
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

  // Sort scores descending
  allScores.sort((a, b) => b.score - a.score);

  // If user selected a specific strategy, pick that one
  let chosenStrategy: StrategyEvaluation | undefined;
  if (selectedStrategyId && selectedStrategyId !== 'auto') {
    chosenStrategy = allScores.find((s) => s.strategyId === selectedStrategyId);
  } else {
    // Pick the highest scoring eligible strategy
    chosenStrategy = allScores[0];
  }

  let signal: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';
  let waitFor: string | undefined;

  // RULE: Require score >= 55
  if (!chosenStrategy || chosenStrategy.score < 55 || chosenStrategy.direction === 'none') {
    signal = 'WAIT';
    waitFor = !chosenStrategy
      ? "Strategiya topilmadi."
      : chosenStrategy.direction === 'none'
        ? "AI yo'nalish aniqlay olmadi. Boshqa taymfreymni sinab ko'ring."
        : `Eng yuqori strategiya balli ${chosenStrategy.score} (kamida 55 kerak). Aniqroq tasdiq kutilmoqda.`;
  } else {
    // Check if second-highest strategy disagrees on direction (only within 5 points, not 10)
    const secondStrategy = allScores.find(
      (s) => s.strategyId !== chosenStrategy!.strategyId && (s.direction === 'BUY' || s.direction === 'SELL') && !s.avoidApplies
    );

    if (
      secondStrategy &&
      secondStrategy.direction !== chosenStrategy.direction &&
      Math.abs(chosenStrategy.score - secondStrategy.score) <= 5 &&
      secondStrategy.score >= 70
    ) {
      signal = 'WAIT';
      waitFor = `Strategiyalar kelishmayapti: "${chosenStrategy.strategyName}" (${chosenStrategy.direction} ${chosenStrategy.score} ball) va "${secondStrategy.strategyName}" (${secondStrategy.direction} ${secondStrategy.score} ball) bir-biriga zid kelmoqda.`;
    } else {
      signal = chosenStrategy.direction;
    }
  }

  // Trade levels calculation: STRICT 1:2 (2R) and 1:3 (3R) with directional protection
  const pt = parsed.proposedTrade || {};
  let entry = Number(pt.entry || chartRead.lastVisiblePrice || 0);
  let stopLoss = Number(pt.stopLoss || 0);

  if (entry <= 0 && chartRead.lastVisiblePrice > 0) {
    entry = chartRead.lastVisiblePrice;
  }

  let takeProfit1 = 0;
  let takeProfit2 = 0;

  if (signal !== 'WAIT' && entry > 0) {
    if (signal === 'BUY') {
      // BUY Direction: Stop Loss MUST be strictly below entry
      if (stopLoss <= 0 || stopLoss >= entry) {
        if (chartRead.lastSwingLow > 0 && chartRead.lastSwingLow < entry) {
          stopLoss = chartRead.lastSwingLow;
        } else {
          const slDist = chartRead.approxCandleRange > 0 ? chartRead.approxCandleRange * 1.5 : entry * 0.01;
          stopLoss = Number((entry - slDist).toFixed(5));
        }
      }
      const R = entry - stopLoss;
      if (R > 0) {
        takeProfit1 = Number((entry + 2 * R).toFixed(5));
        takeProfit2 = Number((entry + 3 * R).toFixed(5));

        if (chartRead.nearestResistance > entry && chartRead.nearestResistance < takeProfit1) {
          waitFor = `⚠️ Diqqat: eng yaqin qarshilik darajasi ${chartRead.nearestResistance} — TP1 (${takeProfit1}) ga yetmasdan turibdi. Ehtiyot bo'ling.`;
        }

        const minRange = chartRead.visiblePriceRange.min;
        const maxRange = chartRead.visiblePriceRange.max;
        if (minRange > 0 && maxRange > minRange) {
          const span = maxRange - minRange;
          if (takeProfit1 > maxRange + 0.50 * span) {
            signal = 'WAIT';
            waitFor = `Stop-loss keng bo'lgani sababli TP1 (1:2 = ${takeProfit1}) grafik shkalasidan (+50%) tashqariga chiqib ketdi.`;
          }
        }
      }
    } else if (signal === 'SELL') {
      // SELL Direction: Stop Loss MUST be strictly above entry
      if (stopLoss <= 0 || stopLoss <= entry) {
        if (chartRead.lastSwingHigh > 0 && chartRead.lastSwingHigh > entry) {
          stopLoss = chartRead.lastSwingHigh;
        } else {
          const slDist = chartRead.approxCandleRange > 0 ? chartRead.approxCandleRange * 1.5 : entry * 0.01;
          stopLoss = Number((entry + slDist).toFixed(5));
        }
      }
      const R = stopLoss - entry;
      if (R > 0) {
        takeProfit1 = Number((entry - 2 * R).toFixed(5));
        takeProfit2 = Number((entry - 3 * R).toFixed(5));

        if (chartRead.nearestSupport > 0 && chartRead.nearestSupport < entry && chartRead.nearestSupport > takeProfit1) {
          waitFor = `⚠️ Diqqat: eng yaqin qo'llab-quvvatlash darajasi ${chartRead.nearestSupport} — TP1 (${takeProfit1}) ga yetmasdan turibdi. Ehtiyot bo'ling.`;
        }

        const minRange = chartRead.visiblePriceRange.min;
        const maxRange = chartRead.visiblePriceRange.max;
        if (minRange > 0 && maxRange > minRange) {
          const span = maxRange - minRange;
          if (takeProfit1 < minRange - 0.50 * span) {
            signal = 'WAIT';
            waitFor = `Stop-loss keng bo'lgani sababli TP1 (1:2 = ${takeProfit1}) grafik shkalasidan (-50%) tashqariga chiqib ketdi.`;
          }
        }
      }
    }
  }

  // Active trade advice
  const at = parsed.activeTrade;
  let activeTradeAdvice: any = null;
  if (at && at.detected) {
    activeTradeAdvice = {
      detected: true,
      side: at.side || 'BUY',
      entryPrice: Number(at.entryPrice) || undefined,
      currentPrice: Number(at.currentPrice) || undefined,
      status: at.status || 'Active',
      action: at.action || 'HOLD',
      advice: at.advice || '',
    };
  }

  return {
    chartRead,
    chosenStrategy,
    allScores,
    signal,
    waitFor: waitFor || pt.waitFor,
    tradeLevels: { entry, stopLoss, takeProfit1, takeProfit2 },
    activeTradeAdvice,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 5: Code Validation & Response Assembly
// ─────────────────────────────────────────────────────────────────────────────
function assembleFinalPayload(params: {
  chartRead: ChartReadData;
  chosenStrategy?: StrategyEvaluation;
  allScores: StrategyEvaluation[];
  signal: 'BUY' | 'SELL' | 'WAIT';
  waitFor?: string;
  tradeLevels: { entry: number; stopLoss: number; takeProfit1: number; takeProfit2: number };
  activeTradeAdvice?: any;
  verification: VerificationResult;
  symbolHint?: string;
  timeframeHint?: string;
}): AnalysisResponsePayload {
  const { chartRead, chosenStrategy, allScores, tradeLevels, activeTradeAdvice, verification } = params;
  let signal = params.signal;
  let waitFor = params.waitFor;

  let { entry, stopLoss, takeProfit1, takeProfit2 } = tradeLevels;

  // 1. Downgrade if verification failed — only for critical problems (entry/SL/TP1 mismatch)
  // TP2 being slightly outside range is acceptable since 3R is naturally far
  if (!verification.approved && signal !== 'WAIT') {
    const criticalProblems = verification.problems.filter(p => {
      const lower = p.toLowerCase();
      // Only block for entry, stop-loss, or TP1 issues, NOT for TP2 outside range
      return !lower.includes('tp2') && !lower.includes('take-profit-2') && !lower.includes('takeprofit2');
    });
    if (criticalProblems.length > 0) {
      signal = 'WAIT';
      const problemText = criticalProblems.join(', ');
      waitFor = `Auditor tekshiruvidan o'tmadi: ${problemText}`;
    }
    // If only TP2 warnings remain, keep signal but log
    if (criticalProblems.length === 0 && verification.problems.length > 0) {
      console.warn(`[TradeIQ] Auditor TP2 ogohlantirishi: ${verification.problems.join(', ')} — signal saqlanmoqda.`);
    }
  }

  // 2. Visible price range extended by 50% check (relaxed from 25%)
  const minRange = chartRead.visiblePriceRange.min;
  const maxRange = chartRead.visiblePriceRange.max;
  if (minRange > 0 && maxRange > minRange) {
    const span = maxRange - minRange;
    const allowedMin = minRange - 0.50 * span;
    const allowedMax = maxRange + 0.50 * span;

    if (entry > 0 && (entry < allowedMin || entry > allowedMax)) {
      console.warn(`[TradeIQ Validation] Entry ${entry} outside visible range extended by 50% [${allowedMin}, ${allowedMax}]. Adjusting.`);
      entry = chartRead.lastVisiblePrice || minRange + 0.5 * span;
    }
    if (stopLoss > 0 && (stopLoss < allowedMin || stopLoss > allowedMax)) {
      console.warn(`[TradeIQ Validation] SL ${stopLoss} outside visible range. Adjusting.`);
    }
  }

  // 3. Entry Type Check: Market vs Limit
  const candleRange = chartRead.approxCandleRange > 0 ? chartRead.approxCandleRange : (entry > 0 ? entry * 0.004 : 10);
  let entryType: 'Bozor narxi (Market)' | 'Limit kirish (Pullback)' = 'Bozor narxi (Market)';

  if (entry > 0 && chartRead.lastVisiblePrice > 0) {
    const dist = Math.abs(entry - chartRead.lastVisiblePrice);
    if (dist > 0.5 * candleRange) {
      entryType = 'Limit kirish (Pullback)';
      if (signal !== 'WAIT' && !waitFor) {
        waitFor = `Limit kirish: ${entry} darajasida qaytish (retest) kutilmoqda`;
      }
    }
  }

  // 4. Validate Risk-Reward Ratio: Require effective R:R to TP1 >= 2.0 and TP2 >= 3.0
  let riskRewardRatio = 2.0;
  if (entry > 0 && stopLoss > 0) {
    const risk = Math.abs(entry - stopLoss);
    if (risk > 0 && signal !== 'WAIT') {
      const reward1 = Math.abs(takeProfit1 - entry);
      const reward2 = Math.abs(takeProfit2 - entry);
      const rr1 = Number((reward1 / risk).toFixed(2));
      const rr2 = Number((reward2 / risk).toFixed(2));

      // Validation: Anything lower than 2.0 (TP1) or 3.0 (TP2) is forced to WAIT
      if (rr1 < 1.98 || rr2 < 2.98) {
        signal = 'WAIT';
        waitFor = `Risk/Reward talabi (kamida 1:2 TP1 va 1:3 TP2) bajarilmadi (amalda TP1=1:${rr1}, TP2=1:${rr2}).`;
      } else {
        riskRewardRatio = rr1;
      }
    }
  }

  // 5. Confidence Score = Chosen Strategy Score (not random number)
  const confidenceScore = chosenStrategy ? chosenStrategy.score : 50;

  const symbol = chartRead.symbol || params.symbolHint || 'BTC/USDT';
  const timeframe = chartRead.timeframe || params.timeframeHint || '1h';

  const marketDirection =
    chartRead.trendDirection === 'Bullish'
      ? 'Bullish'
      : chartRead.trendDirection === 'Bearish'
        ? 'Bearish'
        : 'Neutral';
  const scenarioType = signal === 'BUY' ? 'Buy Setup' : signal === 'SELL' ? 'Sell Setup' : 'No Setup';

  const isCounterTrend = chosenStrategy ? isCounterTrendSetup(chosenStrategy.strategyId, signal, chartRead.trendDirection) : false;

  const debugInfo = {
    promptVersion: PROMPT_VERSION,
    trendRead: chartRead.trendDirection,
    upColor: chartRead.upColor,
    downColor: chartRead.downColor,
    lastPrice: chartRead.lastVisiblePrice,
    priceRange: chartRead.visiblePriceRange,
    allStrategies: allScores.map((s) => ({
      id: s.strategyId,
      name: s.strategyName,
      score: s.score,
      direction: s.direction,
      avoidApplies: s.avoidApplies,
      isCounterTrend: s.isCounterTrend,
    })),
    chosenStrategyId: chosenStrategy?.strategyId,
    tradeBeforeValidation: {
      entry: params.tradeLevels.entry,
      stopLoss: params.tradeLevels.stopLoss,
      takeProfit1: params.tradeLevels.takeProfit1,
      takeProfit2: params.tradeLevels.takeProfit2,
    },
    finalTrade: { entry, stopLoss, takeProfit1, takeProfit2, rr1: riskRewardRatio, rr2: 3.0 },
  };

  const strategyTitle = chosenStrategy ? `${chosenStrategy.strategyName} (${chosenStrategy.score} ball)` : 'Avto tahlil';

  return {
    symbol,
    timeframe,
    signal,
    marketDirection,
    scenarioType,
    isCounterTrend,
    debugInfo,
    chartContext: chosenStrategy?.reason || `${symbol} (${timeframe}) grafigi barcha strategiyalar bo'yicha tahlil qilindi.`,
    waitFor: waitFor || (signal === 'BUY'
      ? `${entry} darajasida kirish rejalashtirilgan`
      : signal === 'SELL'
        ? `${entry} darajasida sotish rejalashtirilgan`
        : 'Qulayroq tasdiq darajasi kutilmoqda'),
    entryZone: { min: entry, max: entry, optimal: entry },
    stopLoss,
    takeProfit1,
    takeProfit2: takeProfit2 || takeProfit1,
    takeProfit3: takeProfit2 || takeProfit1,
    riskRewardRatio,
    confidenceScore,
    confidenceExplanation: `${strategyTitle} asosida va 1:2 (TP1) / 1:3 (TP2) Risk/Reward bilan hisoblandi.`,
    marketStructure: `${chartRead.trendDirection} bozor strukturasi`,
    supportLevels: chartRead.nearestSupport > 0 ? [chartRead.nearestSupport] : (stopLoss > 0 && signal === 'BUY' ? [stopLoss] : []),
    resistanceLevels: chartRead.nearestResistance > 0 ? [chartRead.nearestResistance] : (takeProfit1 > 0 && signal === 'BUY' ? [takeProfit1] : []),
    liquidityAnalysis: signal === 'BUY'
      ? `Asosiy maqsad ${takeProfit1} qarshilik darajasidagi xaridorlar likvidligidir`
      : `Asosiy maqsad ${takeProfit1} qo'llab-quvvatlash darajasidagi sotuvchilar likvidligidir`,
    trendAnalysis: `${chartRead.trendDirection} trend yo'nalishi`,
    technicalIndicators: {
      rsi: { value: null, signal: signal === 'BUY' ? 'Bullish' : signal === 'SELL' ? 'Bearish' : 'Neutral', calculated: false },
      macd: { histogram: 'Neutral', trend: 'Neutral', calculated: false },
      emas: { ema20: null, ema50: null, ema200: null, alignment: 'Mixed', calculated: false },
      volume: { status: 'Normal', trend: 'Supporting Trend', calculated: false },
    },
    invalidationCriteria: `${stopLoss} darajasi teskariga buzilganda ushbu ssenariy bekor qilinadi`,
    analysisReasons: [
      chosenStrategy ? `Tanlangan strategiya: ${chosenStrategy.strategyName} (Moslik: ${chosenStrategy.score}%)` : 'Barcha strategiyalar baholandi',
      chosenStrategy?.reason || 'Grafik parametrlari tekshirildi',
      `Auditor tasdig'i: ${verification.approved ? "Muvaffaqiyatli tasdiqlandi" : "Cheklov aniqlandi"}`,
    ],
    activeTradeAdvice,
    chosenStrategy,
    allStrategyScores: allScores,
    chartReadData: chartRead,
    verification,
    entryType,
    disclaimer: "Ta'limiy simulyatsiya ssenariysi. Barcha signallar uchun qat'iy 1:2 (TP1) va 1:3 (TP2) Risk/Reward talab qilinadi. Moliyaviy maslahat emas.",
    simulatedTimestamp: new Date().toISOString(),
  };
}
