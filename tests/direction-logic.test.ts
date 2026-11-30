import { describe, it } from 'node:test';
import assert from 'node:assert';
import { evaluateStrategySelection } from '../server/aiService.js';
import { isCounterTrendSetup } from '../src/strategies.js';

console.log('=== RUNNING DIRECTION & RR LOGIC UNIT TESTS ===');

// Test 1: BUY Direction Math (SL < Entry, TP1 = Entry + 2R, TP2 = Entry + 3R)
{
  const mockParsed = {
    chartRead: {
      symbol: 'BTC/USDT',
      timeframe: '1h',
      readable: true,
      visiblePriceAxis: [90000, 92000, 94000, 96000],
      lastVisiblePrice: 92000,
      visiblePriceRange: { min: 89000, max: 97000 },
      trendDirection: 'Bullish',
      upColor: 'Green',
      downColor: 'Red',
      lastSwingHigh: 94000,
      lastSwingLow: 91000,
      nearestSupport: 91000,
      nearestResistance: 95000,
      approxCandleRange: 200,
    },
    strategyScores: [
      {
        strategyId: 'trend_pullback',
        conditionsMet: ['Trend Higher High', 'Pullback to EMA'],
        conditionsNotMet: [],
        score: 85,
        direction: 'BUY',
        avoidApplies: false,
        reason: 'Uptrend pullback confirmed',
      },
    ],
    proposedTrade: {
      entry: 92000,
      stopLoss: 91000, // R = 1000
    },
  };

  const res = evaluateStrategySelection(mockParsed as any);
  assert.strictEqual(res.signal, 'BUY', 'Signal must be BUY');
  assert.strictEqual(res.tradeLevels.entry, 92000, 'Entry must be 92000');
  assert.strictEqual(res.tradeLevels.stopLoss, 91000, 'Stop loss must be 91000');
  assert(res.tradeLevels.stopLoss < res.tradeLevels.entry, 'BUY Stop loss must be below entry');

  const R = res.tradeLevels.entry - res.tradeLevels.stopLoss;
  assert.strictEqual(R, 1000, 'Risk R must be 1000');
  assert.strictEqual(res.tradeLevels.takeProfit1, 94000, 'BUY TP1 must be exactly Entry + 2R (94000)');
  assert.strictEqual(res.tradeLevels.takeProfit2, 95000, 'BUY TP2 must be exactly Entry + 3R (95000)');

  const rr1 = (res.tradeLevels.takeProfit1 - res.tradeLevels.entry) / R;
  const rr2 = (res.tradeLevels.takeProfit2 - res.tradeLevels.entry) / R;
  assert.strictEqual(rr1, 2.0, 'Effective RR to TP1 must be exactly 2.0');
  assert.strictEqual(rr2, 3.0, 'Effective RR to TP2 must be exactly 3.0');
  console.log('✓ Test 1 Passed: BUY trade levels and 1:2 / 1:3 R:R math are exact.');
}

// Test 2: SELL Direction Math (SL > Entry, TP1 = Entry - 2R, TP2 = Entry - 3R)
{
  const mockParsed = {
    chartRead: {
      symbol: 'ETH/USDT',
      timeframe: '1h',
      readable: true,
      visiblePriceAxis: [3000, 3200, 3400, 3600],
      lastVisiblePrice: 3400,
      visiblePriceRange: { min: 2900, max: 3700 },
      trendDirection: 'Bearish',
      upColor: 'Green',
      downColor: 'Red',
      lastSwingHigh: 3500,
      lastSwingLow: 3200,
      nearestSupport: 3100,
      nearestResistance: 3500,
      approxCandleRange: 20,
    },
    strategyScores: [
      {
        strategyId: 'resistance_supply_rejection',
        conditionsMet: ['Lower High rejection', 'Bearish engulfing'],
        conditionsNotMet: [],
        score: 85,
        direction: 'SELL',
        avoidApplies: false,
        reason: 'Downtrend resistance rejection confirmed',
      },
    ],
    proposedTrade: {
      entry: 3400,
      stopLoss: 3500, // R = 100
    },
  };

  const res = evaluateStrategySelection(mockParsed as any);
  assert.strictEqual(res.signal, 'SELL', 'Signal must be SELL');
  assert.strictEqual(res.tradeLevels.entry, 3400, 'Entry must be 3400');
  assert.strictEqual(res.tradeLevels.stopLoss, 3500, 'Stop loss must be 3500');
  assert(res.tradeLevels.stopLoss > res.tradeLevels.entry, 'SELL Stop loss must be above entry');

  const R = res.tradeLevels.stopLoss - res.tradeLevels.entry;
  assert.strictEqual(R, 100, 'Risk R must be 100');
  assert.strictEqual(res.tradeLevels.takeProfit1, 3200, 'SELL TP1 must be exactly Entry - 2R (3200)');
  assert.strictEqual(res.tradeLevels.takeProfit2, 3100, 'SELL TP2 must be exactly Entry - 3R (3100)');

  const rr1 = (res.tradeLevels.entry - res.tradeLevels.takeProfit1) / R;
  const rr2 = (res.tradeLevels.entry - res.tradeLevels.takeProfit2) / R;
  assert.strictEqual(rr1, 2.0, 'Effective RR to TP1 must be exactly 2.0');
  assert.strictEqual(rr2, 3.0, 'Effective RR to TP2 must be exactly 3.0');
  console.log('✓ Test 2 Passed: SELL trade levels and 1:2 / 1:3 R:R math are exact.');
}

// Test 3: BUY Inverted SL Correction (Model provided SL >= entry)
{
  const mockParsed = {
    chartRead: {
      symbol: 'SOL/USDT',
      timeframe: '1h',
      readable: true,
      visiblePriceAxis: [180, 190, 200, 210],
      lastVisiblePrice: 200,
      visiblePriceRange: { min: 175, max: 215 },
      trendDirection: 'Bullish',
      lastSwingHigh: 210,
      lastSwingLow: 195, // Swing low available
      nearestSupport: 195,
      nearestResistance: 210,
      approxCandleRange: 2,
    },
    strategyScores: [
      {
        strategyId: 'trend_pullback',
        conditionsMet: ['Trend up'],
        conditionsNotMet: [],
        score: 80,
        direction: 'BUY',
        avoidApplies: false,
        reason: 'Uptrend pullback',
      },
    ],
    proposedTrade: {
      entry: 200,
      stopLoss: 205, // INVERTED SL (205 > 200 for BUY)
    },
  };

  const res = evaluateStrategySelection(mockParsed as any);
  assert.strictEqual(res.signal, 'BUY');
  assert(res.tradeLevels.stopLoss < res.tradeLevels.entry, 'Inverted SL must be corrected to below entry');
  assert.strictEqual(res.tradeLevels.stopLoss, 195, 'Corrected SL must use structural swing low (195)');
  assert.strictEqual(res.tradeLevels.takeProfit1, 210, 'TP1 must be 200 + 2*(200-195) = 210');
  assert.strictEqual(res.tradeLevels.takeProfit2, 215, 'TP2 must be 200 + 3*(200-195) = 215');
  console.log('✓ Test 3 Passed: BUY inverted stop-loss was safely corrected using structural swing low.');
}

// Test 4: SELL Inverted SL Correction (Model provided SL <= entry)
{
  const mockParsed = {
    chartRead: {
      symbol: 'XAU/USD',
      timeframe: '15m',
      readable: true,
      visiblePriceAxis: [2600, 2650, 2700],
      lastVisiblePrice: 2650,
      visiblePriceRange: { min: 2580, max: 2720 },
      trendDirection: 'Bearish',
      lastSwingHigh: 2670, // Swing high available
      lastSwingLow: 2630,
      nearestSupport: 2620,
      nearestResistance: 2670,
      approxCandleRange: 5,
    },
    strategyScores: [
      {
        strategyId: 'breakout_retest',
        conditionsMet: ['Breakdown confirmed'],
        conditionsNotMet: [],
        score: 75,
        direction: 'SELL',
        avoidApplies: false,
        reason: 'Bearish breakdown',
      },
    ],
    proposedTrade: {
      entry: 2650,
      stopLoss: 2640, // INVERTED SL (2640 < 2650 for SELL)
    },
  };

  const res = evaluateStrategySelection(mockParsed as any);
  assert.strictEqual(res.signal, 'SELL');
  assert(res.tradeLevels.stopLoss > res.tradeLevels.entry, 'Inverted SL must be corrected to above entry');
  assert.strictEqual(res.tradeLevels.stopLoss, 2670, 'Corrected SL must use structural swing high (2670)');
  assert.strictEqual(res.tradeLevels.takeProfit1, 2610, 'TP1 must be 2650 - 2*(2670-2650) = 2610');
  assert.strictEqual(res.tradeLevels.takeProfit2, 2590, 'TP2 must be 2650 - 3*(2670-2650) = 2590');
  console.log('✓ Test 4 Passed: SELL inverted stop-loss was safely corrected using structural swing high.');
}

// Test 5: Trend-Following Bonus vs Counter-Trend Penalty
{
  // Bullish market:
  // - trend_pullback (BUY) should receive +10 bonus
  // - liquidity_sweep_reversal (SELL) without key level should receive -15 penalty
  const mockParsed = {
    chartRead: {
      symbol: 'BTC/USDT',
      timeframe: '1h',
      readable: true,
      visiblePriceAxis: [90000, 95000],
      lastVisiblePrice: 92000,
      visiblePriceRange: { min: 89000, max: 96000 },
      trendDirection: 'Bullish',
      lastSwingHigh: 94000,
      lastSwingLow: 91000,
      nearestSupport: 91000,
      nearestResistance: 0, // NO key resistance
      approxCandleRange: 200,
    },
    strategyScores: [
      {
        strategyId: 'trend_pullback',
        conditionsMet: ['Trend HH/HL'],
        conditionsNotMet: [],
        score: 75,
        direction: 'BUY',
        avoidApplies: false,
        reason: 'Uptrend pullback',
      },
      {
        strategyId: 'liquidity_sweep_reversal',
        conditionsMet: ['Sweep'],
        conditionsNotMet: [],
        score: 75,
        direction: 'SELL',
        avoidApplies: false,
        reason: 'Counter-trend short attempt',
      },
    ],
    proposedTrade: { entry: 92000, stopLoss: 91000 },
  };

  const res = evaluateStrategySelection(mockParsed as any);
  const trendStrat = res.allScores.find((s) => s.strategyId === 'trend_pullback');
  const counterStrat = res.allScores.find((s) => s.strategyId === 'liquidity_sweep_reversal');

  assert.strictEqual(trendStrat?.score, 85, 'Trend follower with trend must receive +10 bonus (75 -> 85)');
  assert.strictEqual(counterStrat?.score, 60, 'Counter-trend without key level must receive -15 penalty (75 -> 60)');
  assert.strictEqual(res.signal, 'BUY', 'Trend-aligned BUY must be selected over counter-trend SELL');
  assert.strictEqual(res.chosenStrategy?.strategyId, 'trend_pullback');
  console.log('✓ Test 5 Passed: Trend bonus (+10) and counter-trend penalty (-15) successfully applied.');
}

// Test 6: Trend setup with TP1 outside visible range must remain SELL/BUY (not blocked into WAIT)
{
  const mockParsed = {
    chartRead: {
      symbol: 'EUR/USD',
      timeframe: '15m',
      readable: true,
      visiblePriceAxis: [1.088, 1.090, 1.092],
      lastVisiblePrice: 1.08900,
      visiblePriceRange: { min: 1.08800, max: 1.09200 }, // span = 0.00400
      trendDirection: 'Bearish',
      upColor: 'Green',
      downColor: 'Red',
      lastSwingHigh: 1.09100,
      lastSwingLow: 1.08850,
      nearestSupport: 0,
      nearestResistance: 1.09100,
      approxCandleRange: 0.00030,
    },
    strategyScores: [
      {
        strategyId: 'resistance_supply_rejection',
        conditionsMet: ['Lower Highs', 'Bearish continuation'],
        conditionsNotMet: [],
        score: 80,
        direction: 'SELL',
        avoidApplies: false,
        reason: 'Bearish trend rejection',
      },
    ],
    proposedTrade: {
      entry: 1.08900,
      stopLoss: 1.09100, // R = 0.00200
    },
  };

  const res = evaluateStrategySelection(mockParsed as any);
  // TP1 = 1.08900 - 2 * 0.00200 = 1.08500. This is below minRange (1.08800) and below minRange - 0.5*span (1.08600).
  // It MUST NOT be cancelled into WAIT!
  assert.strictEqual(res.signal, 'SELL', 'Signal must remain SELL even if TP1 targets new low beyond chart');
  assert.strictEqual(res.tradeLevels.takeProfit1, 1.08500, 'TP1 must be exactly 1.08500');
  assert.strictEqual(res.tradeLevels.takeProfit2, 1.08300, 'TP2 must be exactly 1.08300');
  console.log('✓ Test 6 Passed: Trend setup with TP1 outside visible range preserves SELL signal (NOT cancelled into WAIT).');
}

console.log('\nALL 6 DIRECTION & RR LOGIC UNIT TESTS PASSED SUCCESSFULLY! ✓\n');
