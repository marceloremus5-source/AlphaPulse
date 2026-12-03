/* Pulse tutorials: a help center, a Guide button on every section, and step-by-step spotlight tours.
   Each section has a full walkthrough (every topic in order) and short topic tutorials. */
window.PulseGuide = function(AP){
const {$, esc, store, SNAP} = AP;

/* ------------------------------------------------------------------ content
   A step is [target selector or '', heading, text, options]. Options: v = view to show first,
   open: 'wl' opens the watchlist panel, top: scroll to the top, act: a function to run first. */
const st = (t, h, b, o) => Object.assign({t, h, b}, o || {});
const pickATM = () => { if (!AP.paper?.selected()) document.querySelector('#options tr.atm td.pk[data-opt="C"]')?.click(); };

const ALL_GUIDES = [
{key: 'start', title: 'Getting started', view: 'stock', sec: [],
 intro: 'What Pulse shows, where everything lives, and how to tell the data is live.',
 tuts: [
  {title: 'A quick tour of Pulse', steps: [
    st('', 'Welcome to Pulse', 'Pulse shows live prices, charts, research and news for US stocks, and lets you practise trading with pretend money. This tour takes about two minutes. Use <b>Next</b>, or the arrow keys.'),
    st('#q', 'Search any stock', 'Type a ticker (like <b>NVDA</b>) or a company name (like <b>Apple</b>) and pick a result. Press <b>/</b> anywhere to jump here.', {top: true}),
    st('#strip', 'Your watchlist strip', 'Each chip is a stock on your watchlist with its price and today\'s change. Click one to open it.'),
    st('#sec-chart .head', 'The stock you are looking at', 'The big number is the latest trade price, with today\'s change underneath. Below that you can see exactly when the price was updated.'),
    st('#views', 'The views', '<b>Home</b> is your day at a glance, <b>Stock</b> has the chart and analysis, <b>Trade</b> has paper trading and options, <b>Markets</b> has the whole market, <b>World</b> has the news, economy, odds and trends that move it, and <b>Research</b> has company details and news.'),
    st('#status', 'Market status', 'Shows whether US markets are open, in pre-market (4:00 to 9:30 AM ET), after hours (4:00 to 8:00 PM ET) or closed.', {top: true}),
    st('#learnBtn', 'Tutorials any time', 'Every section has a <b>Guide</b> button with a full walkthrough and short topic tutorials. This <b>Learn</b> button opens all of them.', {top: true}),
    st('#setBtn', 'Make it yours', 'The gear opens <b>Settings</b>: where the app starts, how fast prices update, chart defaults, alerts, paper trading and backups.', {top: true})]},
  {title: 'The views', steps: [
    st('#views', 'Home view', 'Market status with a countdown to the open or close, the major indexes, your watchlist with today\'s line for each stock, your paper account, what is coming up and the top headlines.'),
    st('#views', 'Stock view', 'The chart, the outlook scorecard, relative strength and trend indicators for the selected stock.'),
    st('#views', 'Trade view', 'Paper trading with $100,000 of pretend money, and the live options chain you can trade from.'),
    st('#views', 'Markets view', 'Index levels, a sector heatmap, the day\'s biggest movers, market news, a stock screener and your watchlist\'s movers.'),
    st('#views', 'World view', 'What moves the whole market: the themes in the news from over 100 sources, prices around the world, the economy in numbers, prediction-market odds, news for every area, the coming week, internet trends and disaster alerts.'),
    st('#views', 'Research view', 'Company profile and results, upcoming events, what is moving the stock, news from many publishers and SEC filings. The view you pick is remembered.')]},
  {title: 'Is the data live?', steps: [
    st('#xcheck', 'The live indicator', 'A green dot with <b>updated just now</b> means prices are streaming in. While the market is open the app checks for new prices every 2 seconds and shows them as soon as they arrive. If updates stop, it turns gold and the app reconnects by itself.', {v: 'stock'}),
    st('#xcheck', 'A second opinion on the price', 'The app checks the price against Nasdaq\'s own real-time feed every 15 seconds. <b>Matches Nasdaq</b> means the two independent sources agree. It also shows the current bid and ask and how many shares are offered at each.'),
    st('#asof', 'Exactly when', 'The time of the last trade in Eastern time, plus your own time if you are elsewhere, and whether the quote is real-time.'),
    st('#ext', 'Pre-market and after hours', 'Outside regular hours, the extended-hours price appears here. The big price stays at the regular-session close.')]},
  {title: 'Keyboard and quick moves', steps: [
    st('#q', 'Search from anywhere', 'Press <b>/</b> to focus the search box. Use <b>↑ ↓</b> to move through results, <b>Enter</b> to open one and <b>Esc</b> to close the list.', {top: true}),
    st('#chart', 'Hover for exact numbers', 'Move the pointer over the chart, or drag a finger across it on a phone, to read the price, change and volume at any moment.'),
    st('', 'Tutorials by keyboard', 'In any tutorial, <b>→</b> goes forward, <b>←</b> goes back and <b>Esc</b> closes it. You can also click the page during a tutorial to try things out.')]},
  {title: 'The shared copy of the app', steps: [
    st('', 'Live app or snapshot', 'The app on your computer is live. The shared claude.ai copy is a snapshot saved after the close for a few tickers, refreshed each weekday. A banner at the top says which one you are using.'),
    st('', 'What the snapshot cannot do', 'In the snapshot, prices do not move, search only finds the saved tickers, the screener and Compare are hidden, paper trades use saved prices, and World shows the news, figures and odds as they were when it was saved.')]},
 ]},

{key: 'home', title: 'Home', view: 'home', sec: ['hm-hero'],
 intro: 'Your day at a glance: the market, your watchlist, your practice account, upcoming events and headlines.',
 tuts: [
  {title: 'Market status and the indexes', steps: [
    st('#hmMarket', 'Open or closed, and for how long', 'Whether US markets are open, and how long until they close or next open. Regular hours are 9:30 AM to 4:00 PM Eastern on weekdays; if the market is shut for a holiday, it says so.'),
    st('#hmIdx', 'The market in six numbers', 'The S&P 500, Nasdaq Composite, Dow Jones and Russell 2000, the VIX fear gauge and the 10-year Treasury yield, with today\'s change.')]},
  {title: 'Your watchlist at a glance', steps: [
    st('#hmWatch', 'One card per stock', 'Each card shows the price, today\'s change and a small line of today\'s trading. The dashed line is yesterday\'s close, so a line above it means the stock is up.'),
    st('#hmWatch', 'Tags', 'Cards add the outlook read once you have opened that stock, a gold tag when earnings are within two weeks, and your gain or loss if you entered a cost. Tap a card to open the stock.')]},
  {title: 'Paper account and what is coming up', steps: [
    st('#hmPaper', 'Your practice account', 'Account value and how it has changed since you started, plus open profit or loss and working orders. <b>Open paper trading</b> takes you to the Trade view.'),
    st('#hmSoon', 'Coming up', 'The next two weeks of earnings reports and ex-dividend dates for your watchlist, plus major economic releases, in date order.')]},
  {title: 'Headlines and shortcuts', steps: [
    st('#hmNews', 'Top headlines', 'The six newest stories from the Market news feed. <b>All market news</b> opens the full list with publisher filters.'),
    st('#hmLearn', 'Keep learning', 'Your tutorial progress with a button to continue where you left off, plus shortcuts to search, the screener, Markets, World and Settings.')]},
 ]},

{key: 'settings', title: 'Settings', view: 'settings', sec: ['st-general'],
 intro: 'Every setting explained: start page, time zone, data speed, chart defaults, alerts, paper trading, tutorials and backups.',
 tuts: [
  {title: 'Start page and time zone', steps: [
    st('#setStart', 'Start on', 'Choose the view Pulse opens with: Home, the view you used last, or a specific one.'),
    st('#setLocal', 'Your local time', 'Times are always shown in US Eastern time. Leave this on to see your own time beside them, for example 9:30 AM ET (6:30 AM PST).')]},
  {title: 'Live data speed and the price check', steps: [
    st('#setSpeed', 'How fast prices update', '<b>Live streaming</b> pushes new prices about every 2 seconds while the market is open. <b>Every 5 seconds</b> and <b>Every 30 seconds</b> ask less often and use less data and battery.'),
    st('#setXc', 'Check prices against Nasdaq', 'When on, the app compares each price with Nasdaq\'s real-time feed every 15 seconds and shows the bid and ask under the price.')]},
  {title: 'Chart defaults', steps: [
    st('#st-chart', 'Set up the chart once', 'Pick the time range, line or candles, which lines appear on the price and which panels appear below it. These are the same switches as the buttons on the chart, so changing either changes both.')]},
  {title: 'Alerts and notifications', steps: [
    st('#st-alerts', 'Where alerts go', 'Alerts are checked on this computer even with the page closed. <b>Mac notifications</b> shows them in Notification Center; <b>Send a test</b> checks it works. <b>Phone notifications</b> sends them to the free ntfy app. <b>Quiet hours</b> holds them overnight and sends one summary.'),
    st('#setNotify', 'Browser notifications', 'Also show alerts as browser notifications while the page is open. Usually not needed when Mac notifications are on.'),
    st('#setEarn', 'Earnings reminders', 'Turn the day-before and day-of earnings reminders for your watchlist on or off.'),
    st('#setOpenWl', 'Per-stock alerts', 'Price, day-move and volume alerts are set for each stock in the watchlist panel; this button opens it. The <b>Watchlist events</b> switches above add alerts for every watchlist stock: trend crossings, RSI extremes, 8-K filings, analyst changes and heavy options trading.')]},
  {title: 'Paper trading options', steps: [
    st('#setCash', 'Starting cash', 'How much pretend money a reset gives you, from $1,000 to $100,000,000. It applies the next time you reset.'),
    st('#setConfirm', 'Confirm orders', 'When on, the first press of the order button shows the details and a second press places it, which prevents accidental trades.'),
    st('#st-paper [data-twice]', 'Reset', 'Starts the practice account over. Press twice within five seconds to confirm.')]},
  {title: 'Tutorials and your data', steps: [
    st('#st-learn', 'Tutorials', 'Replay the welcome tour, or clear your tutorial progress to start the checklist again.'),
    st('#st-backup', 'Back up and restore', '<b>Download backup</b> saves your watchlist, alerts, price lines, settings, paper account and journal to a file. <b>Choose backup file</b> restores one. <b>Erase everything</b> wipes it all from this computer after a second press.')]},
 ]},

{key: 'watch', title: 'Search, watchlist and alerts', view: 'stock', sec: [],
 intro: 'Find stocks, keep a watchlist, track your own cost and set alerts for prices, big moves, heavy volume and earnings.',
 tuts: [
  {title: 'Find any stock', steps: [
    st('#q', 'Search by ticker or name', 'Start typing. Results show US-listed stocks, ETFs and funds with their exchange. Pick one with the mouse, or with the arrow keys and Enter.', {top: true}),
    st('#q', 'Know the ticker already?', 'Type it and press Enter, even if it is not in the results. The app opens it and tells you if no data exists for it.', {top: true})]},
  {title: 'Build your watchlist', steps: [
    st('#star', 'The star', 'Click the star next to a stock\'s name to add it to your watchlist. Click it again to remove it.'),
    st('#strip', 'The strip', 'Watchlist stocks appear here with live prices. A gold border means one of its price alerts has fired.'),
    st('#wlBtn', 'The watchlist panel', 'Open this to see every stock with its change, and to reorder, remove, set your cost and set alerts.', {top: true})]},
  {title: 'Organize the watchlist', steps: [
    st('#wlDrop', 'Reorder and remove', 'Use <b>▲</b> and <b>▼</b> to move a stock up or down; the strip follows the same order. <b>✕</b> removes it.', {open: 'wl', top: true}),
    st('#wlDrop', 'Saved for you', 'The list is saved by the app on this computer, so every browser here shows the same watchlist.', {open: 'wl', top: true})]},
  {title: 'Track your own cost', steps: [
    st('#wlDrop', 'Your cost per share', 'Enter what you paid per share in <b>Your cost per share</b>. This is optional and stays on your computer.', {open: 'wl', top: true}),
    st('#strip', 'Gain or loss at a glance', 'The chip then shows how far the price is above or below your cost, for example <b>+12.40% vs cost</b>.')]},
  {title: 'Price alerts', steps: [
    st('#wlDrop', 'Above and below', 'Enter a price in <b>Alert at or above</b> or <b>Alert at or below</b>. When the price gets there you get a Mac notification, and a message on the page if it is open.', {open: 'wl', top: true}),
    st('#wlDrop', 'Fires once', 'Each price alert fires once; change the price to re-arm it.', {open: 'wl', top: true}),
    st('', 'Works with the page closed', 'Alerts are checked by Pulse on your computer every 30 seconds in market hours, so they fire even when no browser tab is open, as long as the app is running and the computer is awake. Settings, under Alerts, adds phone notifications and quiet hours.')]},
  {title: 'Move, volume and earnings alerts', steps: [
    st('#wlDrop', 'Big moves', '<b>Alert on a day move of ±%</b> fires when the stock is up or down at least that much today, once per day.', {open: 'wl', top: true}),
    st('#wlDrop', 'Heavy volume', '<b>Alert on volume pace × normal</b> fires when today\'s volume is running at that multiple of its normal pace for the time of day (against the 65-day average), for example 1.5.', {open: 'wl', top: true}),
    st('', 'Earnings reminders', 'For every watchlist stock you get a reminder the day before and the day of its earnings report. No setup needed.')]},
 ]},

{key: 'chart', title: 'The price chart', view: 'stock', sec: ['sec-chart'],
 intro: 'Every chart control: ranges, intervals from 1 minute to monthly, candles, moving averages, VWAP, Bollinger Bands, volume profile, RSI, MACD, comparison, zoom, drawing tools and markers.',
 tuts: [
  {title: 'Reading the price header', steps: [
    st('#sec-chart .head', 'Name, price and change', 'Ticker, company and industry on the left. On the right, the latest price and today\'s change in dollars and percent against yesterday\'s close.'),
    st('#asof', 'Time and source', 'When the last trade happened, whether the quote is real-time, and the exchange it trades on.'),
    st('#stats', 'Key numbers', 'Company value, price-to-earnings ratio, 52-week range, volume, today\'s open and range, yesterday\'s close and the 65-day average volume.')]},
  {title: 'Time ranges', steps: [
    st('#ranges', 'Pick a range', '<b>1D</b> is today minute by minute, including pre-market from 4:00 AM ET. <b>1W</b> is the last five trading days. <b>1M</b>, <b>6M</b> and <b>1Y</b> use one point per day. <b>5Y</b> uses one point per week.'),
    st('#rc', 'Change over the range', 'How much the stock moved over the range you picked. On 1D, the dashed line is yesterday\'s close, so you see at a glance whether the stock is up or down.')]},
  {title: 'Intervals: 1 minute to monthly', steps: [
    st('#ivWrap', 'How much time each bar covers', 'The <b>Interval</b> list sets how much time each candle (or point on the line) stands for. <b>1D</b> offers 1, 5, 15 and 30 minutes and 1 hour; <b>1W</b> 5 minutes to 1 day; <b>6M</b> and <b>1Y</b> daily or weekly; <b>5Y</b> weekly or monthly.'),
    st('#ivWrap', 'How the bars are built', 'Longer bars are built from the shorter ones the chart already has: the first open, the highest high, the lowest low, the last close and the total volume. Intraday bars line up with the 9:30 AM ET open, weeks start on Monday and months are calendar months.'),
    st('#chart', 'Indicators follow the interval', 'EMA, Bollinger Bands, RSI and MACD are worked out on the bars you see, so RSI (14) on a weekly chart covers 14 weeks. Your choice is remembered for each range.')]},
  {title: 'Line or candles', steps: [
    st('#modes', 'Two chart styles', '<b>Line</b> joins the closing prices. <b>Candles</b> shows each period\'s open, high, low and close.'),
    st('#chart', 'Reading a candle', 'The thick body runs from open to close: green when it closed higher than it opened, red when lower. The thin wick shows the highest and lowest prices.')]},
  {title: 'Hover for exact values', steps: [
    st('#chart', 'The crosshair', 'Point at any spot to see the price, its change from the start of the range, the time and the volume. With indicators on, their values appear too.')]},
  {title: 'Moving averages, EMA and Bollinger Bands', steps: [
    st('#togs', 'Overlay buttons', 'These buttons draw extra lines on the price. Click to turn each on or off; your choices are remembered.'),
    st('#togs', '50-day and 200-day averages', 'The average closing price over the last 50 or 200 trading days. Price above a rising average is a sign of an uptrend. They appear on 1W through 1Y.'),
    st('#togs', 'EMA 20', 'An exponential moving average of the last 20 points. It reacts faster than a simple average because recent prices count more.'),
    st('#togs', 'Bollinger Bands', 'Two lines two standard deviations above and below a 20-point average. Narrow bands mean a quiet market; price at a band means it is stretched relative to recent movement.')]},
  {title: 'VWAP on the 1-day chart', steps: [
    st('#togs', 'Volume-weighted average price', 'On the 1D chart, VWAP is the average price paid today, weighted by how many shares traded at each price. Traders use it as a fair-value line: price above VWAP means today\'s buyers are in profit on average.')]},
  {title: 'Volume profile', steps: [
    st('#togs', 'Volume at each price', '<b>Volume profile</b> adds sideways bars on the right estimating how many shares traded at each price over the bars on screen. It is an estimate: each bar\'s volume is spread evenly between its high and low, because bars don\'t record exactly where inside that range shares traded. Long bars suggest prices where many shares changed hands.'),
    st('#chart', 'Estimated busiest price and value area', 'The gold bar and dotted line are the estimated busiest price (an estimated point of control). The blue bars around it hold about 70% of the estimated volume (the value area). Treat both as rough guides, not exact levels. The legend under the chart gives both. Zoom in and the profile covers only what is on screen.')]},
  {title: 'Volume, RSI and MACD panels', steps: [
    st('#togs', 'Volume', 'Bars under the price show shares traded in each period, green when the price rose and red when it fell.'),
    st('#togs', 'RSI', 'The Relative Strength Index runs from 0 to 100. Above 70 is often called overbought, below 30 oversold. It measures momentum, not value.'),
    st('#togs', 'MACD', 'MACD compares two moving averages. The blue line crossing above the gold signal line suggests momentum turning up; the bars show the gap between them.')]},
  {title: 'Compare with the market', steps: [
    st('#togs', 'Compare', 'Turn on <b>Compare</b> to plot the stock against its sector fund, the S&P 500, the Nasdaq-100 and two peers, all as percent change from the start of the range.', {live: true}),
    st('#chart', 'Who is winning', 'The legend lists each line\'s change at the point you hover. A stock lagging its sector usually has its own problem; one lagging everything may be following the market.', {live: true})]},
  {title: 'Zoom and pan', steps: [
    st('#zooms', 'Zoom', 'Use <b>＋</b> and <b>－</b>, or hold Ctrl or Cmd and scroll over the chart, or pinch on a trackpad or phone.'),
    st('#chart', 'Pan and reset', 'When zoomed in, drag sideways to move through time. <b>Reset zoom</b> returns to the whole range.')]},
  {title: 'Trendlines', steps: [
    st('#draws', 'Draw a trendline', 'Press <b>Trendline</b>, then press on the chart and drag to the second point (or click one point, then the other). Points stick to a candle\'s high, low, open or close when you are close to it, which makes it easy to join two lows.'),
    st('#chart', 'Where the trend is now', 'The line carries on to the right edge as a dashed line, labeled with the price it reaches at the latest bar. To adjust a line, drag one of its end dots.')]},
  {title: 'Fibonacci retracements', steps: [
    st('#draws', 'Draw the levels', 'Press <b>Fibonacci</b> and drag from the start of a move to its end, for example from a swing low up to a swing high. The tool marks 0%, 23.6%, 38.2%, 50%, 61.8%, 78.6% and 100% of the move, measured back from where you finished.'),
    st('#chart', 'Reading them', 'When a stock pulls back after a run, traders watch these levels for where the pullback might pause. They are a common reference, not a prediction.')]},
  {title: 'Price lines', steps: [
    st('#draws', 'The Price line tool', 'Press <b>Price line</b>, then click the chart at a price to draw a horizontal line there, such as a support level or your target. Click an existing line to remove it.'),
    st('#chart', 'Price lines are alerts too', 'When the price crosses one of your lines you get an alert, once per line per day.')]},
  {title: 'Erasing and keeping drawings', steps: [
    st('#draws', 'Eraser and Clear', '<b>Eraser</b> turns what is under the pointer red; click to remove it. <b>Clear</b> removes every drawing and price line on this stock after a second press. Press <b>Esc</b> to stop drawing.'),
    st('#chart', 'Saved for each stock', 'Drawings are saved for each stock in this browser. They keep their dates and prices, so they line up on every range and interval, and they also appear in the side-by-side charts.')]},
  {title: 'Markers on the chart', steps: [
    st('#chart', 'Earnings and dividends', 'On daily charts, a gold <b>E</b> marks an earnings report and a blue <b>D</b> an ex-dividend date. Hover over one for the details. The next earnings date appears at the right edge.'),
    st('#chart', 'Your paper trades', 'Green ▲ marks are your paper-trading buys and red ▼ marks are sells, so you can see your entries and exits against the price.')]},
 ]},

{key: 'multi', title: 'Side-by-side charts', view: 'stock', sec: ['sec-multi'],
 intro: 'Watch two, three or four charts at once, each with its own stock, range, interval and style.',
 tuts: [
  {title: 'Set up the charts', steps: [
    st('#mcLayout', 'How many charts', 'Pick <b>2</b>, <b>3</b> or <b>4 charts</b>. On a phone they stack one under another.'),
    st('#mcGrid', 'Each chart is separate', 'Type a ticker in a chart\'s box and press Enter, then choose its range, interval and Line or Candles. For example, the same stock on 1D and 1Y, or a stock next to its sector fund. Your setup is remembered.')]},
  {title: 'Reading and opening them', steps: [
    st('#mcGrid', 'Hover for values', 'Point at a chart to see the price, the change from the start of its range, the time, the volume and, with candles, the open, high and low.'),
    st('#mcGrid', 'Open in the main chart', '<b>Open</b> shows that stock in the big chart above, with all the indicators and drawing tools. Trendlines, Fibonacci levels and price lines you draw there also appear here.')]},
 ]},

{key: 'outlook', title: 'Outlook scorecard', view: 'stock', sec: ['sec-outlook'],
 intro: 'A weighted tally of ten signals that sums up the evidence, and a track record of how often it was right.',
 tuts: [
  {title: 'What the read means', steps: [
    st('#outlook .orow', 'Bullish, Neutral or Bearish', 'The read adds up the signals below. It is <b>Bullish</b> or <b>Bearish</b> only when the score passes a quarter of the maximum possible in that direction; otherwise it is <b>Neutral</b>.'),
    st('#outlook .orow', 'It is a summary, not a forecast', 'It tells you whether the trend, momentum, analysts and volume mostly agree. It does not predict tomorrow\'s price.')]},
  {title: 'The signals and their weights', steps: [
    st('#outlook .sigs', 'Each signal votes', 'Every card shows a signal, its value and its vote. Green is positive, red negative, grey neutral.'),
    st('#outlook .sigs', 'Weights', 'Slow, structural signals (price against the 200-day average, and the 50-day against the 200-day) count double. One day\'s volume counts half. Everything else counts once.')]},
  {title: 'The track record and its baseline', steps: [
    st('#outlook .sent', 'Logged every day at the close', 'The app records each stock\'s read once per trading day at the closing price, then checks the price one and five trading days later.'),
    st('#outlook .sent', 'Compare with the baseline', 'A hit rate only means something next to the baseline: how often simply calling “up” every time would have been right. Rates are greyed out until 20 calls have been scored.')]},
  {title: 'Using the scorecard sensibly', steps: [
    st('', 'Good habits', 'Use the read to check your own thinking, not to replace it. Look at which signals disagree, check the track record against its baseline, and remember no set of indicators reliably predicts short-term moves.')]},
 ]},

{key: 'rel', title: 'Relative strength', view: 'stock', sec: ['sec-rel'],
 intro: 'How the stock is doing against its sector, the market and its biggest competitors.',
 tuts: [
  {title: 'Reading the table', steps: [
    st('#rel', 'Rows and columns', 'The top row is this stock. Below it are its sector fund, the Nasdaq-100 and S&P 500, and its largest peers by company value. Columns show the change today, over 5 days, 1 month and 3 months.')]},
  {title: 'Leads and lags', steps: [
    st('#rel', 'Ahead or behind', 'The last column says by how many percentage points this stock <b>leads</b> (is ahead of) or <b>lags</b> (is behind) each row over one month. Lagging its sector and peers points to a company-specific issue.')]},
  {title: 'Jump to a peer', steps: [
    st('#rel', 'Click any row', 'Click a sector fund, index or peer to open it. The page scrolls back to the top on the new stock. In the shared copy only the saved tickers open; the others are plain text.')]},
 ]},

{key: 'tech', title: 'Trend, momentum and volume', view: 'stock', sec: ['sec-tech'],
 intro: 'Six numbers that describe the stock\'s trend, momentum and trading activity.',
 tuts: [
  {title: 'Distance from the averages', steps: [
    st('#tech', '50-day and 200-day', 'How far the price is above or below its 50-day and 200-day averages. Far above can mean extended; far below can mean oversold or a broken trend.')]},
  {title: 'RSI and VWAP', steps: [
    st('#tech', 'RSI (14-day)', 'Momentum from 0 to 100 using the last 14 daily closes. Below 30 is oversold, above 70 overbought.'),
    st('#tech', 'Today\'s VWAP', 'The volume-weighted average price for today\'s regular session, and how far the price is from it.')]},
  {title: 'Volume pace versus volume so far', steps: [
    st('#tech', 'Volume pace', 'Today\'s volume adjusted for the time of day, against the 65-day average. Trading is heaviest at the open and close, so 2.0× at noon means the day is on track for double the usual volume.'),
    st('#tech', 'Volume so far', 'Shares traded so far today against an average full day, with no time adjustment.')]},
 ]},

{key: 'broker', title: 'Brokerage account', view: 'trade', sec: ['sec-broker'],
 intro: 'Trade real stocks through your own Alpaca account: connect it, practise with Alpaca\'s pretend money, review every order, and only then turn on real money. Covers take-profit and stop-loss, dollar amounts and recurring buys.',
 tuts: [
  {title: 'Connecting your Alpaca account', steps: [
    st('#sec-broker', 'What this section does', 'It sends orders to a brokerage account you own at Alpaca, a US broker. The app never holds your money; Alpaca does. Until you connect, this section shows the setup steps.'),
    st('#broker', 'Your keys stay on this Mac', 'You create API keys in Alpaca\'s dashboard and paste them into a file on this computer. The app reads them there, never shows them in the page, and sends them only to Alpaca. Never paste keys into a chat or email.')]},
  {title: 'Practice first, then real money', steps: [
    st('#bkBadge', 'Which account you are using', '<b>PRACTICE</b> means Alpaca\'s paper account: real market prices, pretend money. <b>REAL MONEY</b> turns the whole section red and trades your funded account.'),
    st('#broker', 'Turning on real money', 'Real money stays off until you add live keys to the keys file, set <b>allow_live</b> to true, and type REAL MONEY in the app. You can switch back to practice at any time with one button.')]},
  {title: 'Reviewing and placing an order', steps: [
    st('#broker', 'Fill in the ticket', 'Choose the stock, Buy or Sell, the number of shares and the order type, then press <b>Review order</b>. Nothing is sent yet.'),
    st('#broker', 'Check the review', 'The review shows exactly what will be sent, the estimated cost from the live bid and ask, your buying power and any warnings, such as the market being closed.'),
    st('#broker', 'Place it', 'Press <b>Place real order</b> (or <b>Place practice order</b>) within 60 seconds. Each review can be placed only once, so a double click cannot buy twice.')]},
  {title: 'Buying by dollar amount', steps: [
    st('#broker', 'Shares or dollars', 'On a Buy, switch <b>Shares</b> to <b>Dollars</b> and type an amount, such as $250. Alpaca buys whole and part shares at the market price; the review says about how many you get.'),
    st('#broker', 'The rules', 'A dollar amount is a Market order, good for today only, during regular hours, from $1 up. Not every stock can be bought in parts; the review checks with Alpaca. You can also type part of a share, such as 0.5, in Shares (good for today only).')]},
  {title: 'Take-profit and stop-loss on a buy', steps: [
    st('#broker', 'Attach your exits', 'On a Market or Limit buy of whole shares, tick <b>Add take-profit / stop-loss</b> and enter one price or both. <b>Use these</b> fills in 10% above and 5% below as a starting point.'),
    st('#broker', 'What happens', 'When the buy fills, Alpaca places the exits for you: a sell at the take-profit price and a stop at the stop-loss price. When one fills, the other is canceled. With <b>Today only</b>, the exits end at today\'s close too; with <b>Until canceled</b> they stay until one fills (Alpaca cancels open orders after 90 days).'),
    st('#broker', 'Reading the review', 'The review shows what you would make at the take-profit, what you would lose at the stop-loss and the reward-to-risk ratio. A stop-loss becomes a market order when it triggers, so in a fast drop it can fill below your price.')]},
  {title: 'Protecting shares you already own', steps: [
    st('#broker', 'Protect…', 'Press <b>Protect…</b> next to a position, or choose Sell with the order type <b>Take profit + stop loss</b>. Enter a take-profit above the current price and a stop-loss below it.'),
    st('#broker', 'One cancels the other', 'The two are sent as a pair: whichever price is reached first sells your shares and cancels the other. Both show in Open orders with a tag, and canceling one cancels both. This needs whole shares.')]},
  {title: 'Recurring buys, with your OK each time', steps: [
    st('#broker', 'Set up a plan', 'Under <b>Recurring buys</b>, press <b>+ New recurring buy</b>. Choose the stock, a dollar amount or a number of shares, and how often: every trading day, every week or two weeks on a weekday, or every month on a day from 1 to 28. A date on a market holiday moves to the next trading day.'),
    st('#broker', 'Pulse reminds, you decide', 'On each date at the 9:30 AM ET open, Pulse sends a reminder through your alerts (Mac, phone and this page) and shows the buy at the top of this section. <b>Review</b> fills in the order and shows the usual review; nothing is bought until you press Place. <b>Skip this one</b> passes on that date.'),
    st('#broker', 'Pause, resume or delete', 'A plan belongs to the account it was made in, practice or real money. <b>Pause</b> stops the reminders; <b>Resume</b> starts them again from the next date. The list shows the next date and whether the last one was placed or skipped.')]},
  {title: 'Order types and how long they last', steps: [
    st('#broker', 'Market, limit, stop', '<b>Market</b> fills now at the best price. <b>Limit</b> fills only at your price or better. <b>Stop</b> becomes a market order when the price reaches your stop. <b>Stop limit</b> becomes a limit order there instead.'),
    st('#broker', 'Today only or until canceled', '<b>Today only</b> orders expire at the close. <b>Until canceled</b> orders stay open across days. Only limit orders that are good for today can trade before the open or after the close.')]},
  {title: 'Cancelling, selling and limits', steps: [
    st('#broker', 'Open orders and positions', 'Open orders have a <b>Cancel</b> button, and <b>Cancel all</b> stops everything at once. Linked exit orders carry a tag such as <b>bracket · stop-loss</b>. <b>Sell…</b> on a position fills the ticket to sell it all, for you to review.'),
    st('#broker', 'Safety limits', 'The app refuses any order larger than your <b>max_order_value</b> (starting at $1,000) and more than <b>max_orders_per_day</b> real-money orders. Short selling, options and borrowing on margin through the ticket are not offered. Every order is logged on this Mac.')]},
 ]},

{key: 'paper', title: 'Paper trading', view: 'trade', sec: ['sec-paper'],
 intro: 'Practise trading stocks and options with $100,000 of pretend money. No real orders are ever placed.',
 tuts: [
  {title: 'Your practice account', steps: [
    st('#ptStats', 'Account summary', 'Account value is cash plus the current value of your positions. Open profit or loss is on positions you still hold; closed profit or loss is locked in from trades you finished.'),
    st('#ptEq', 'Account value over time', 'The curve tracks your account value; the dashed line is the $100,000 you started with. Everything is kept in this browser.')]},
  {title: 'Placing a stock order', steps: [
    st('#ptTicket', 'The ticket', 'Choose <b>Stock</b>, then <b>Buy</b> or <b>Sell</b>, and enter the number of shares. <b>Market</b> fills right away at the current price.'),
    st('#ptGo', 'Send it', 'Press the green button to buy (red to sell). The line beside it shows roughly what the order costs.'),
    st('#ptMsg', 'Confirmation', 'A message confirms the fill and the price, or explains why the order could not be placed, such as not enough cash.')]},
  {title: 'Limit and stop orders', steps: [
    st('#ptTicket', 'Limit', 'A <b>Limit</b> buy fills only at or below your price; a limit sell only at or above it. Use it to avoid paying more than you want.'),
    st('#ptTicket', 'Stop', 'A <b>Stop</b> sell triggers when the price falls to your level, then sells at the market. A stop buy triggers when the price rises to it.'),
    st('#ptOrders', 'Working orders', 'Orders that have not filled wait here, with a <b>Cancel</b> button. They are checked against live prices while this page is open, and against the prices you missed when you come back.')]},
  {title: 'Stop-loss and take-profit', steps: [
    st('#ptTicket', 'Attach exits to a buy', 'When buying, fill in <b>Stop-loss</b> (below the price) and <b>Take-profit</b> (above it). Both become working sell orders as soon as the buy fills.'),
    st('#ptOrders', 'One cancels the other', 'When one of the pair fills, the other is cancelled, so you never sell the same shares twice.')]},
  {title: 'Managing positions', steps: [
    st('#ptPos', 'Positions', 'Each holding with its quantity, average cost, current price, value and profit or loss. A negative quantity is a short position.'),
    st('#ptPos', 'Close', '<b>Close</b> sells everything you hold in that position at the current price (or buys back a short). Its stop-loss and take-profit orders are cancelled with it.')]},
  {title: 'Your trade journal', steps: [
    st('#ptJournal', 'Results that teach you', 'Every closed trade is listed with entry, exit and profit or loss, plus your win rate, average win against average loss, and best and worst trades.'),
    st('#ptJournal', 'Write a note', 'Add a note to each trade: why you took it and what happened. Reviewing notes is how practice turns into skill.')]},
  {title: 'Day trades and resetting', steps: [
    st('#ptDT', 'Day-trade counter', 'Counts positions opened and closed on the same day. The old rule limiting accounts under $25,000 to three day trades in five business days was replaced on June 4, 2026 by intraday margin standards (FINRA Notice 26-10); brokers have until October 20, 2027 to switch. The counter is still a useful check on how often you trade.'),
    st('#ptDT', 'Start over', 'The <b>Reset account</b> button below erases all practice trades. Tap it twice to confirm.')]},
  {title: 'Your trades on the chart', steps: [
    st('#chart', 'Entries and exits', 'Your paper buys show as green ▲ and sells as red ▼ on the Stock view\'s chart, at the price you traded.', {v: 'stock'})]},
 ]},

{key: 'options', title: 'Options', view: 'trade', sec: ['sec-options'],
 intro: 'From reading the option chain to buying, selling and spreading options on paper, and what the market expects around earnings.',
 tuts: [
  {title: 'Calls and puts in plain words', steps: [
    st('', 'What an option is', 'An option is a contract that gives the right, not the obligation, to buy or sell 100 shares at a set price (the <b>strike</b>) until a set date (the <b>expiry</b>).'),
    st('', 'Calls', 'A <b>call</b> gains value when the stock rises above the strike. Buying a call is a bet that the price goes up, with your loss limited to what you paid.'),
    st('', 'Puts', 'A <b>put</b> gains value when the stock falls below the strike. Buying a put is a bet on a fall, or insurance for shares you own.'),
    st('', 'Prices are per share', 'Quotes are per share and one contract covers 100 shares, so a price of $2.50 costs $250 per contract.')]},
  {title: 'Reading the option chain', steps: [
    st('#options table', 'Layout', 'Calls are on the left, puts on the right, and the strike price runs down the middle. The highlighted row is the strike nearest the current share price.'),
    st('#options table', 'Columns', 'For each contract: <b>Bid</b> and <b>Ask</b>, the <b>Last</b> trade price, <b>Volume</b> traded today and <b>Open interest</b>, the number of contracts already outstanding.')]},
  {title: 'Bid, ask and the spread', steps: [
    st('#options tr.atm', 'Two prices', 'The bid is the best price someone will pay; the ask is the best price someone will sell at. Buying fills at the ask and selling at the bid, here and in paper trading.'),
    st('#options tr.atm', 'Watch the gap', 'A wide gap between bid and ask is a hidden cost: you lose it the moment you trade. Busy strikes near the share price usually have the tightest spreads.')]},
  {title: 'Picking an expiry', steps: [
    st('#opBar', 'The expiry menu', 'Choose when the contracts expire. The chain and all totals update for that date.', {live: true}),
    st('#opBar', 'Time costs money', 'Longer-dated options cost more because the stock has more time to move. That extra value shrinks every day, faster as expiry gets close.', {live: true})]},
  {title: 'Volume, open interest and unusual activity', steps: [
    st('#options table', 'Activity', 'Volume is contracts traded today. Open interest is contracts still open from earlier days.'),
    st('#options .fact', 'Unusually heavy contracts', 'Listed above the chain are contracts where today\'s volume is at least twice the open interest. That often means fresh positioning, though it does not say whether traders are buying or selling.')]},
  {title: 'The put/call ratio', steps: [
    st('#options .stats', 'Puts against calls', 'The ratio divides put volume (or open interest) by call volume for this expiry, across every strike. Above 1 means more puts than calls, often a sign of caution or hedging; well below 1 suggests bullish positioning.')]},
  {title: 'Buying a call or put on paper', steps: [
    st('#options tr.atm', 'Tap a price', 'Tap any call or put cell in the chain. That contract loads into the paper-trading ticket with its live bid and ask.'),
    st('#ptOpt', 'Check the contract', 'The box shows the contract, its bid and ask, and whether the price is a live quote from the chain.', {act: pickATM}),
    st('#ptTicket', 'Buy it', 'With the <b>Options</b> tab and <b>Buy</b> selected, enter the number of contracts and press <b>Buy option</b>. It fills at the ask.')]},
  {title: 'Reading the payoff diagram', steps: [
    st('#ptOpt', 'Profit or loss at expiry', 'The blue line shows your profit or loss at expiry for every possible share price; the dashed line marks today\'s price. Above the flat zero line you make money.', {act: pickATM}),
    st('#ptOpt', 'Breakeven, best and worst', 'Underneath: the share price where you break even, the most you can make and the most you can lose. It includes options you already hold in the same ticker and expiry.')]},
  {title: 'Selling options and collateral', steps: [
    st('#ptTicket', 'Sell to open', 'Choose <b>Sell</b> on the Options tab to write a contract and collect the bid. You keep that money if the option expires worthless, but your risk can be large.'),
    st('', 'Collateral', 'Selling a put needs cash equal to the strike × 100. Selling a call needs 100 shares per contract, or their value in cash if you do not own them. The app checks this before filling.')]},
  {title: 'Building a spread', steps: [
    st('', 'Two legs', 'A spread is one option bought and another sold, same type and expiry, different strikes. Example: buy the $150 call and sell the $160 call.'),
    st('#ptOpt', 'Place them one after the other', 'Buy the first leg, then pick the second strike and sell it. The app recognises the pair and only asks for collateral equal to the gap between strikes, and the payoff diagram shows the combined result.', {act: pickATM})]},
  {title: 'What happens at expiration', steps: [
    st('', 'Automatic settlement', 'At expiry the app settles each option at its value in the money: for a call, the share price minus the strike; for a put, the strike minus the price; or zero. It uses the closing share price on the expiry day, and happens the next time the page is open.')]},
  {title: 'The implied move around earnings', steps: [
    st('#fwd', 'What options expect', 'In the Research view\'s events card, the options-implied move is the cost of the strike nearest the price, call plus put. It is roughly how far the market expects the stock to move by that expiry, in either direction.', {v: 'research'}),
    st('#company', 'Compare with history', 'The Company card shows how far the stock moved after each recent report, and whether options are pricing more or less than usual.', {v: 'research'})]},
 ]},

{key: 'markets', title: 'Markets overview', view: 'markets', sec: ['sec-markets'],
 intro: 'The whole market at a glance: indexes, fear gauge, interest rates, sectors and the biggest movers.',
 tuts: [
  {title: 'Indexes, VIX and the 10-year yield', steps: [
    st('#mkIdx', 'The big indexes', 'S&P 500 (500 large US companies), Nasdaq Composite (tech-heavy), Dow Jones (30 blue chips) and Russell 2000 (smaller companies).'),
    st('#mkIdx', 'VIX and rates', 'The VIX measures how much movement options traders expect; higher means more fear. The 10-year Treasury yield drives borrowing costs and often moves growth stocks.')]},
  {title: 'The sector heatmap', steps: [
    st('#mkHeat', 'Sectors today', 'Each tile is a sector fund, coloured green for up and red for down, darker for bigger moves. Click a tile to open that sector\'s fund.')]},
  {title: 'Today\'s movers', steps: [
    st('#mkGain', 'Gainers, losers and most active', 'The day\'s biggest rises, falls and most-traded stocks, among companies worth $2 billion or more. Quotes are live and refresh about once a minute. Click any row to open the stock.', {live: true})]},
 ]},

{key: 'mnews', title: 'Market news', view: 'markets', sec: ['sec-mnews'],
 intro: 'Business and markets headlines from more than a dozen major public sources in one list.',
 tuts: [
  {title: 'Where the headlines come from', steps: [
    st('#mnFeeds', 'Sources checked', 'The app collects headlines from CNBC, MarketWatch, The Wall Street Journal, the Financial Times, The New York Times, BBC, The Guardian, Fortune, Investor\'s Business Daily, Investing.com, PR Newswire, the Federal Reserve and the SEC. A struck-out source did not answer this time.'),
    st('#mnews', 'Newest first', 'Stories from the last three days, newest first, with duplicates removed. Click a headline to read it on the publisher\'s site; some sites need a subscription.')]},
  {title: 'Filtering by publisher', steps: [
    st('#mnChips', 'Publisher filters', 'Tap a publisher to see only its stories; the number is how many it has. <b>All</b> shows everything. <b>Show more</b> at the bottom lists up to 80.')]},
 ]},

{key: 'screener', title: 'Stock screener', view: 'markets', sec: ['sec-screener'],
 intro: 'Filter about 2,000 US-listed companies worth $2 billion or more with live quotes.',
 tuts: [
  {title: 'Setting filters', steps: [
    st('#scForm', 'Filters', 'Choose a <b>Sector</b>, a minimum <b>Company value</b>, <b>Today\'s move</b>, and a price range. Results update as you change them.', {live: true}),
    st('#scForm', 'Sort', '<b>Sort by</b> largest companies, top gainers, top losers or most active.', {live: true})]},
  {title: 'Reading the results', steps: [
    st('#screener', 'The results', 'Each row has the price, today\'s change, company value, volume and sector. Click a row to open the stock. The count of matches is shown above.', {live: true})]},
  {title: 'Example screens', steps: [
    st('', 'Ideas to try', 'Big technology stocks having a rough day: Sector Technology, value $50B and up, down 3% or more. Momentum among mid-size companies: value $2B and up, up 5% or more, sorted by most active.', {live: true})]},
 ]},

{key: 'movers', title: 'Watchlist movers', view: 'markets', sec: ['sec-movers'],
 intro: 'Your own watchlist split into today\'s gainers and drops.',
 tuts: [
  {title: 'Your gainers and drops', steps: [
    st('#sec-movers', 'Sorted by today\'s change', 'Watchlist stocks that are up, biggest first, and those that are down, biggest drop first. Unchanged stocks appear in neither. Click one to open it.')]},
 ]},

{key: 'wdrivers', title: 'What\'s driving markets', view: 'world', sec: ['sec-wdrivers'],
 intro: 'The themes the news is about right now, counted across more than 100 sources, with the prices each one tends to move.',
 tuts: [
  {title: 'Reading the themes', steps: [
    st('#wdNote', 'A day of news', 'Every few minutes World reads over 100 news feeds, from wire services and newspapers to governments and central banks, and sorts the last 24 hours of headlines into themes such as war, interest rates, tariffs, oil and AI.'),
    st('#wDrivers', 'Biggest themes first', 'Each card shows how many stories mention the theme, its share of the day\'s news, and whether that is up or down from the day before. The bar compares it with the busiest theme.'),
    st('#wDrivers', 'Headlines and prices', 'Under each theme are the stories run by the most outlets, and today\'s move in the prices that theme tends to affect: oil and gold for war, Treasury yields for interest rates, chip stocks for AI. Funds open in Pulse.')]},
  {title: 'Using the themes sensibly', steps: [
    st('#wDrivers', 'Attention, not direction', 'A fast-growing theme tells you what traders are reading about, not which way prices will go. Themes are found by words in headlines, so a story can count toward two themes and a few land in the wrong one.')]},
 ]},

{key: 'wprices', title: 'Prices around the world', view: 'world', sec: ['sec-wprices'],
 intro: 'Stock futures, world indexes, Treasury yields, oil, metals, crops, currencies, crypto and sector funds on one board.',
 tuts: [
  {title: 'Reading the board', steps: [
    st('#wPrices', 'Futures and world markets', 'US stock futures trade almost around the clock, so they hint at how Wall Street will open. World indexes cover Europe and Asia and show their last session while their market is shut.'),
    st('#wPrices', 'Colors and changes', 'Each tile has the price and its change since the previous close: green is up, red is down, and darker means a bigger move. Yields change in basis points; 100 bp is one percentage point.'),
    st('#wPrices', 'Commodities, currencies and crypto', 'Oil, natural gas, gold, copper, wheat and more; the dollar against the major currencies; bitcoin and ether. The sector and theme funds at the end open in Pulse.')]},
  {title: 'The yield curve', steps: [
    st('#wPrices', 'Short rates against long rates', 'The line plots Treasury yields from one month to 30 years. Normally longer loans pay more. When short-term yields rise above long-term ones the curve is inverted, which has come before most US recessions, though often long before.')]},
 ]},

{key: 'wodds', title: 'Prediction markets', view: 'world', sec: ['sec-wodds'],
 intro: 'What traders betting real money expect: Fed decisions, inflation, jobs, recession, elections and world events.',
 tuts: [
  {title: 'Reading the odds', steps: [
    st('#wOdds', 'Prices as chances', 'On Kalshi and Polymarket a contract pays $1 if something happens, so its price reads as a chance: 70 cents is 70%. The bar shows the chance and the small number how many points it moved in the last day.'),
    st('#wOdds', 'What is covered', 'The next Fed decisions, the next inflation, jobs and growth figures, recession odds and gas prices from Kalshi, and the most-traded questions on the economy, world affairs, politics, tech and crypto from Polymarket.'),
    st('#wOdds', 'Ranges', 'For a figure like inflation, Kalshi has a contract for each level. World turns them into the chance of each range and shows the likeliest ones.')]},
  {title: 'How far to trust them', steps: [
    st('#wOdds', 'Bets, not forecasts', 'Busy markets tend to be well calibrated, but they can be wrong, and a thinly traded question can swing on a few bets. The trading volume under each card tells you how much money is behind it.')]},
 ]},

{key: 'wecon', title: 'The economy in numbers', view: 'world', sec: ['sec-wecon'],
 intro: 'The latest official figures on inflation, jobs, interest rates and the national debt, and growth around the world.',
 tuts: [
  {title: 'The US figures', steps: [
    st('#wEcon', 'Straight from the source', 'Inflation and jobs come from the Bureau of Labor Statistics, overnight rates from the New York Fed, mortgage rates from Freddie Mac and the national debt from the Treasury. Each tile links to its source.'),
    st('#wEcon', 'Compared with before', 'Each tile has the latest reading, the period it covers and the reading before. Inflation and pay compare with the same month a year earlier. Point at a tile to see what it measures.')]},
  {title: 'Growth around the world', steps: [
    st('#wEcon', 'The World Bank table', 'Yearly growth and inflation for the biggest economies, for the latest year each has reported. Slower growth abroad means less demand for what US companies sell there.')]},
 ]},

{key: 'wnews', title: 'News by area', view: 'world', sec: ['sec-wnews'],
 intro: 'Headlines on world affairs, war, politics, policy and every sector of the market, from publishers, governments and central banks.',
 tuts: [
  {title: 'Choosing an area', steps: [
    st('#wnCats', 'Areas', 'Pick an area: world affairs, war and defense, politics, policy and central banks, the economy, then each sector from tech to real estate and crypto. Each reads its own set of sources.'),
    st('#wnHead', 'Related prices', 'Under the area is today\'s move in the prices most tied to it, such as oil for energy or bank funds for finance.'),
    st('#wnFeeds', 'Sources checked', 'Which sources were read for this area. A struck-out one did not answer this time; the app asks again in a few minutes.')]},
  {title: 'Reading and filtering', steps: [
    st('#wnChips', 'Publisher filters', 'Tap a publisher to see only its stories; the number is how many it has. <b>All</b> shows everything.'),
    st('#wNews', 'Newest first', 'Stories from the last few days, newest first. A story several outlets ran appears once, with how many ran it. Click a headline to read it on the publisher\'s site; some sites need a subscription.')]},
 ]},

{key: 'wcal', title: 'Coming up', view: 'world', sec: ['sec-wcal'],
 intro: 'The dates that move the whole market: Fed decisions, economic releases, earnings from the biggest companies and IPOs.',
 tuts: [
  {title: 'Reading the calendar', steps: [
    st('#wCal', 'Day by day', 'The coming days in order, with Fed decisions highlighted. Economic releases show their time in Eastern time, the forecast and the previous reading, and the actual figure once it is out.'),
    st('#wCal', 'Earnings and IPOs', 'Earnings from companies worth $10 billion or more, and whether each reports before the open or after the close; click a ticker to open it. Expected IPOs show their price range, and recently priced ones are listed underneath.')]},
 ]},

{key: 'wtrends', title: 'Internet trends', view: 'world', sec: ['sec-wtrends'],
 intro: 'What people are searching, reading, discussing and building, and the stocks and coins getting the most attention.',
 tuts: [
  {title: 'The lists', steps: [
    st('#wTrends', 'Searches and reading', 'Google\'s fastest-rising searches in the US and Wikipedia\'s most-read pages from yesterday show what the public is paying attention to.'),
    st('#wTrends', 'Investors\' chatter', 'The stocks mentioned most on Reddit\'s investing forums (counted by ApeWisdom), the tickers trending on Stocktwits and the coins trending on CoinGecko. Tickers open in Pulse.'),
    st('#wTrends', 'What builders are excited about', 'The top stories on Hacker News, trending projects on GitHub and new launches on Product Hunt: early signs of where technology is heading.')]},
  {title: 'A word of caution', steps: [
    st('#wTrends', 'Popular is not a signal', 'Crowds pile into stocks that then fall as often as they rise. Use these lists to see what others are watching, not as a reason to buy.')]},
 ]},

{key: 'whaz', title: 'Disasters and storms', view: 'world', sec: ['sec-whaz'],
 intro: 'Earthquakes, hurricanes, floods, volcanoes, droughts and wildfires big enough to disrupt supplies or hit insurers.',
 tuts: [
  {title: 'Reading the alerts', steps: [
    st('#wHaz', 'Where they come from', 'Significant earthquakes from the US Geological Survey, orange and red alerts from GDACS (the disaster alert system run with the UN and the EU), and active Atlantic and East Pacific storms from the National Hurricane Center.'),
    st('#wHaz', 'Alert levels', 'The colored tag is the expected impact, from green (lowest) through yellow and orange to red. Orange and red events are highlighted. Click one for the full report.')]},
 ]},

{key: 'wsrc', title: 'World\'s sources', view: 'world', sec: ['sec-wsrc'],
 intro: 'Every news feed and data source World reads, whether each one answered, and the free sources it leaves out.',
 tuts: [
  {title: 'Checking the sources', steps: [
    st('#wSrc', 'All free and public', 'World reads only free, public sources, with no keys or sign-ups. Open <b>News feeds by area</b> to see each feed: a green dot answered last time, a red one did not, and the number is how many stories it gave.'),
    st('#wSrc', 'Data sources and what is left out', '<b>Data sources</b> lists the agencies, exchanges and sites behind the figures, odds and trends. <b>Free sources left out</b> says which ones need a key or turn away automated readers.')]},
 ]},

{key: 'company', title: 'Company', view: 'research', sec: ['sec-company'],
 intro: 'What the company does, its earnings history and reactions, its recent results and how heavily it is shorted.',
 tuts: [
  {title: 'Company profile', steps: [
    st('#company', 'About the company', 'A short description and a link to the company\'s website.')]},
  {title: 'Earnings and how the stock reacted', steps: [
    st('#company', 'Actual against expected', 'For the last four quarters: earnings per share reported, what analysts expected, and the surprise in percent.'),
    st('#company', 'The reaction', 'The stock\'s move in the session after each report. The summary compares the average move with what options are pricing for the next report, so you can see whether the market expects a bigger or smaller reaction than usual.')]},
  {title: 'Quarterly results', steps: [
    st('#company', 'Revenue and profit', 'Revenue, net income and profit margin for recent quarters, with a bar comparing revenue across them.')]},
  {title: 'Short interest', steps: [
    st('#company', 'Bets against the stock', 'Shares sold short and the change since the last report. <b>Days to cover</b> is how many days of average volume it would take short sellers to buy back; high values can fuel sharp rallies.')]},
 ]},

{key: 'events', title: 'Upcoming events', view: 'research', sec: ['sec-events'],
 intro: 'Earnings and dividend dates, what options and analysts expect, and the economic calendar.',
 tuts: [
  {title: 'Earnings and dividend dates', steps: [
    st('#events', 'Dates that move stocks', 'The next earnings report, with whether it comes before the open or after the close, in Eastern and your own time. The ex-dividend date is the first day buyers no longer get the next dividend.')]},
  {title: 'What options and analysts expect', steps: [
    st('#fwd', 'Implied move', 'How far options expect the stock to move by the first expiry after earnings, in either direction.'),
    st('#fwd', 'Estimates and price targets', 'The consensus earnings estimate with its range and recent revisions, and the average analyst price target with how ratings changed over the month.')]},
  {title: 'The macro calendar', steps: [
    st('#macro', 'Economy-wide events', 'The next two weeks of major US releases and Fed events, such as inflation, jobs, retail sales and Fed minutes, with consensus and previous values. These can move the whole market.')]},
 ]},

{key: 'why', title: 'What\'s moving it', view: 'research', sec: ['sec-why'],
 intro: 'The themes in recent headlines, the numbers behind today\'s move and what analysts think.',
 tuts: [
  {title: 'Headline themes', steps: [
    st('#why', 'Grouped stories', 'The last two days of headlines grouped into themes such as management change, analyst calls, regulation or earnings, with the most covered first. Grouping uses phrases in the headline, so some stories land in the wrong group.')]},
  {title: 'The numbers and the analysts', steps: [
    st('#why', 'The numbers behind the move', 'Today\'s change, volume pace, distance from the 52-week high and low, and how close earnings are.'),
    st('#why', 'Analyst ratings', 'The bar splits analysts into Buy, Hold and Sell, with the average price target and how far it is from today\'s price.')]},
 ]},

{key: 'news', title: 'Stock news and filings', view: 'research', sec: ['sec-news', 'sec-prem'],
 intro: 'Headlines about this stock from many publishers, its official SEC filings, and Barron\'s and MarketWatch coverage.',
 tuts: [
  {title: 'Where the stories come from', steps: [
    st('#newsFeeds', 'Sources checked', 'The app searches Google News (by ticker and by company name), Bing News, Nasdaq and Seeking Alpha, removes duplicates and keeps the last two days. The line shows how many stories came from how many publishers.')]},
  {title: 'Filtering by publisher', steps: [
    st('#newsChips', 'Publisher filters', 'Tap a publisher such as Reuters or Yahoo Finance to see only its stories. <b>Show more</b> lists up to 80.')]},
  {title: 'SEC filings', steps: [
    st('#news', 'Official documents', 'Below the headlines are the company\'s SEC filings from the last 30 days, such as 8-K event reports, quarterly reports and insider trades (Form 4). They open on sec.gov, the official source.')]},
  {title: 'Barron\'s and MarketWatch', steps: [
    st('#sec-prem', 'Premium coverage', 'Recent Barron\'s and MarketWatch stories about this stock. Articles open on their sites, where your own subscription sign-in applies.')]},
 ]},
];

/* ------------------------------------------------------------------ styles */
const css = document.createElement('style');
css.textContent = `
#gdSpot{position:fixed;z-index:60;border-radius:12px;box-shadow:0 0 0 9999px rgba(3,7,18,.62);outline:2px solid var(--accent);pointer-events:none;transition:all .18s ease}
#gdSpot.none{outline:0;width:0!important;height:0!important;left:50%!important;top:50%!important}
#gdTip{position:fixed;z-index:61;width:min(380px,calc(100vw - 24px));background:var(--panel);border:1px solid var(--accent);border-radius:14px;padding:14px 16px 12px;box-shadow:0 20px 50px rgba(0,0,0,.6);color:var(--text)}
#gdTip .meta{font-size:11.5px;color:var(--muted);font-weight:600;letter-spacing:.02em}
#gdTip h3{margin:4px 0 6px;font-size:16px}
#gdTip .body{font-size:13.5px;line-height:1.5;color:#c5d0e6}
#gdTip .gd-prog{height:3px;background:var(--line);border-radius:3px;margin:12px 0 10px;overflow:hidden} #gdTip .gd-prog i{display:block;height:100%;background:var(--accent)}
#gdTip .nav{display:flex;gap:8px;align-items:center}
#gdTip .nav .sp{flex:1}
#gdModal{position:fixed;inset:0;z-index:55;background:rgba(3,7,18,.7);display:flex;justify-content:center;align-items:flex-start;padding:calc(24px + env(safe-area-inset-top,0px)) max(12px,env(safe-area-inset-right,0px)) 24px max(12px,env(safe-area-inset-left,0px));overflow:auto}
#gdModal .panel{width:min(860px,100%);background:var(--bg);border:1px solid var(--line2);border-radius:16px;padding:18px;box-shadow:0 30px 70px rgba(0,0,0,.6)}
#gdModal .top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
#gdModal h2{margin:0;font-size:18px;letter-spacing:0;text-transform:none;flex:1;min-width:160px}
#gdModal .find{flex:1 1 220px;height:38px;padding:0 12px;border-radius:9px;border:1px solid var(--line2);background:var(--panel2);color:var(--text)}
#gdModal .disc{color:var(--muted);font-size:12px;margin:0 0 14px}
.gd-card{border:1px solid var(--line);background:var(--panel);border-radius:12px;padding:14px;margin-bottom:12px}
.gd-card h3{margin:0;font-size:15px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
.gd-card h3 small{color:var(--muted);font-weight:600;font-size:12px}
.gd-card p{margin:4px 0 10px;color:#c5d0e6;font-size:13px}
.gd-full{display:flex;width:100%;text-align:left;gap:10px;align-items:center;border:1px solid var(--accent);background:#12233f;border-radius:10px;padding:10px 12px;min-height:44px;margin-bottom:8px;color:var(--text)}
.gd-full b{flex:1} .gd-full span{color:var(--muted);font-size:12px}
.gd-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:6px}
.gd-t{display:flex;gap:8px;align-items:center;text-align:left;border:1px solid var(--line);background:var(--panel2);border-radius:9px;padding:8px 10px;min-height:40px;color:var(--text);font-size:13px}
.gd-t:hover,.gd-full:hover{border-color:var(--accent)}
.gd-t .ck{flex:none;width:18px;height:18px;border-radius:50%;border:1.5px solid var(--line2);display:grid;place-items:center;font-size:11px;color:#06202e}
.gd-t.done .ck{background:var(--up);border-color:var(--up)}
.gd-t span.n{margin-left:auto;color:var(--muted);font-size:11.5px;flex:none}
@media (prefers-reduced-motion:reduce){#gdSpot{transition:none}}`;
document.head.append(css);

const GUIDES = ALL_GUIDES.filter(g => g.key !== 'broker' || AP.broker);

/* ------------------------------------------------------------------ state */
const done = (v => v && typeof v === 'object' && !Array.isArray(v) ? v : {})(store.get('ap.guideDone', {}));
const tid = (g, i) => g.key + ':' + i;
const fullOf = g => ({id: g.key + ':all', title: 'Full walkthrough', steps: [
  st('', g.title, g.intro + ` This walkthrough covers all ${g.tuts.length} topics in this section, one after another.`),
  ...g.tuts.flatMap(t => t.steps.map(s => Object.assign({}, s, {sub: t.title}))),
  st('', 'That is the whole section', `You have seen every part of ${esc(g.title)}. Each topic is also available on its own from this section's <b>Guide</b> button or the <b>Learn</b> button at the top.`)]});
const stepsCount = g => g.tuts.reduce((a, t) => a + t.steps.length, 0) + 2;
let tour = null, spot = null, tip = null;

/* ------------------------------------------------------------------ tours */
function start(g, tut){
  closeCenter(); end(true);
  tour = {g, tut, i: 0};
  spot = document.createElement('div'); spot.id = 'gdSpot';
  tip = document.createElement('div'); tip.id = 'gdTip'; tip.setAttribute('role', 'dialog'); tip.setAttribute('aria-live', 'polite');
  tip.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-g]'); if (b) act(b.dataset.g); });
  document.body.append(spot, tip);
  show();
}
function act(a){
  if (!tour) return;
  if (a === 'next'){ if (tour.i < tour.tut.steps.length - 1){ tour.i++; show(); } else finish(); }
  else if (a === 'back'){ if (tour.i > 0){ tour.i--; show(); } }
  else if (a === 'close') end();
  else if (a === 'again'){ tour.i = 0; show(); }
  else if (a.startsWith('go:')){ const [, k, i] = a.split(':'); const g = GUIDES.find(x => x.key === k); start(g, i === 'all' ? fullOf(g) : g.tuts[+i]); }
  else if (a === 'center'){ const k = tour.g.key; end(); openCenter(k); }
}
function finish(){
  done[tour.tut.id] = true; store.set('ap.guideDone', done);
  const g = tour.g, i = g.tuts.indexOf(tour.tut), nxt = i >= 0 ? g.tuts[i + 1] : null;
  spot.className = 'none';
  tip.innerHTML = `<div class="meta">${esc(g.title)}</div><h3>Done ✓</h3><div class="body">You finished <b>${esc(tour.tut.title)}</b>.${nxt ? ` Next in this section: <b>${esc(nxt.title)}</b>.` : ''}</div>
    <div class="gd-prog"><i style="width:100%"></i></div>
    <div class="nav"><button class="gd-b ghost" data-g="center">All tutorials</button><span class="sp"></span>${nxt ? `<button class="gd-b" data-g="close">Close</button><button class="gd-b pri" data-g="go:${g.key}:${i + 1}">Next topic</button>` : '<button class="gd-b pri" data-g="close">Close</button>'}</div>`;
  center(); tip.querySelector('.pri')?.focus();
}
function end(quiet){
  if (spot) spot.remove(); if (tip) tip.remove();
  spot = tip = null;
  if (tour && tour.openedWl) $('#wlDrop').classList.remove('open');
  tour = null;
}
function target(){
  const s = tour.tut.steps[tour.i];
  const el = s.t ? document.querySelector(s.t) : null;
  return el && el.getClientRects().length && !el.closest('[hidden]') ? el : null;
}
function show(){
  const s = tour.tut.steps[tour.i], g = tour.g;
  if (AP.setView) AP.setView(s.v || g.view);
  if (s.open === 'wl'){ AP.renderWl?.(); $('#wlDrop').classList.add('open'); tour.openedWl = true; }
  else if (tour.openedWl){ $('#wlDrop').classList.remove('open'); tour.openedWl = false; }
  if (s.act) try{ s.act(); }catch{}
  const pre = s.t ? document.querySelector(s.t) : null, sec = pre?.closest('section[data-sec]');
  if (sec && sec.classList.contains('collapsed')) AP.setCollapsed(sec.id, false);
  const n = tour.tut.steps.length, missing = s.t && !target();
  const note = missing ? (SNAP && s.live ? '<p class="note" style="margin:8px 0 0">This part is only in the live app on your computer, not in the shared snapshot.</p>'
    : '<p class="note" style="margin:8px 0 0">This part is not on screen right now, for example while data is loading.</p>') : '';
  tip.innerHTML = `<div class="meta">${esc(g.title)} · ${esc(s.sub || tour.tut.title)} · ${tour.i + 1} of ${n}</div><h3>${s.h}</h3><div class="body">${s.b}</div>${note}
    <div class="gd-prog"><i style="width:${(tour.i + 1) / n * 100}%"></i></div>
    <div class="nav"><button class="gd-b ghost" data-g="close">Close</button><span class="sp"></span><button class="gd-b" data-g="back" ${tour.i ? '' : 'disabled'}>Back</button><button class="gd-b pri" data-g="next">${tour.i === n - 1 ? 'Finish' : 'Next'}</button></div>`;
  const go = () => {
    if (!tour) return;
    const el = target();
    if (el){
      if (s.top) window.scrollTo(0, 0);
      else {
        el.scrollIntoView({block: el.offsetHeight > innerHeight * 0.55 ? 'start' : 'center'});
        const bar = Math.max($('#views')?.getBoundingClientRect().bottom || 0, 0), r = el.getBoundingClientRect();
        if (r.top < bar + 10) window.scrollBy(0, r.top - bar - 10);
      }
    }
    place(); tip.querySelector('.pri').focus({preventScroll: true});
  };
  s.act ? setTimeout(go, 400) : go();
}
function center(){
  spot.className = 'none';
  const h = tip.offsetHeight;
  tip.style.left = Math.max(12, (innerWidth - tip.offsetWidth) / 2) + 'px';
  tip.style.top = Math.max(12, (innerHeight - h) / 2) + 'px';
}
function place(){
  if (!tour) return;
  const el = target();
  if (!el) return center();
  spot.className = '';
  const r = el.getBoundingClientRect(), p = 6;
  const top = Math.max(4, r.top - p), bottom = Math.min(innerHeight - 4, r.bottom + p);
  Object.assign(spot.style, {left: Math.max(4, r.left - p) + 'px', top: top + 'px',
    width: Math.max(0, Math.min(innerWidth - 8, r.width + 2 * p)) + 'px', height: Math.max(0, bottom - top) + 'px'});
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let y = bottom + 10 + h < innerHeight ? bottom + 10 : top - 10 - h > 0 ? top - 10 - h : innerHeight - h - 12;
  tip.style.top = Math.max(12, y) + 'px';
  tip.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + 'px';
}
let raf = 0;
const replace = () => { if (tour && !raf) raf = requestAnimationFrame(() => { raf = 0; place(); }); };
addEventListener('scroll', replace, {passive: true});
addEventListener('resize', replace);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#gdModal')){ closeCenter(); return; }
  if (!tour || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  if (e.key === 'Escape') end();
  else if (e.key === 'ArrowRight'){ e.preventDefault(); act('next'); }
  else if (e.key === 'ArrowLeft'){ e.preventDefault(); act('back'); }
});

/* ------------------------------------------------------------------ help center */
let only = null, query = '';
function renderCenter(){
  const box = $('#gdList'); if (!box) return;
  const q = query.trim().toLowerCase(), plain = t => t.replace(/<[^>]+>/g, '').toLowerCase();
  const list = GUIDES.filter(g => !only || g.key === only);
  box.innerHTML = list.map(g => {
    const tuts = g.tuts.map((t, i) => ({t, i})).filter(({t}) => !q || plain(t.title).includes(q) || t.steps.some(s => plain(s.h + ' ' + s.b).includes(q)) || plain(g.title).includes(q));
    if (q && !tuts.length) return '';
    const n = g.tuts.filter((t, i) => done[tid(g, i)]).length;
    return `<div class="gd-card"><h3>${esc(g.title)} <small>${n} of ${g.tuts.length} topics done</small></h3><p>${esc(g.intro)}</p>
      <button class="gd-full" data-start="${g.key}:all"><b>Full walkthrough${done[g.key + ':all'] ? ' ✓' : ''}</b><span>${stepsCount(g)} steps · every topic in order</span></button>
      <div class="gd-list">${tuts.map(({t, i}) => `<button class="gd-t ${done[tid(g, i)] ? 'done' : ''}" data-start="${g.key}:${i}"><span class="ck">${done[tid(g, i)] ? '✓' : ''}</span>${esc(t.title)}<span class="n">${t.steps.length} step${t.steps.length === 1 ? '' : 's'}</span></button>`).join('')}</div></div>`;
  }).join('') || '<div class="none">No tutorial matches that search.</div>';
  $('#gdAll').hidden = !only;
}
function openCenter(key){
  end(); closeCenter();
  only = key || null; query = '';
  const m = document.createElement('div'); m.id = 'gdModal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Tutorials');
  const total = GUIDES.reduce((a, g) => a + g.tuts.length, 0), finished = GUIDES.reduce((a, g) => a + g.tuts.filter((t, i) => done[tid(g, i)]).length, 0);
  m.innerHTML = `<div class="panel"><div class="top"><h2>${key ? 'Tutorials: ' + esc(GUIDES.find(g => g.key === key).title) : 'Learn Pulse'}</h2>
      <input class="find" id="gdFind" type="search" placeholder="Search tutorials, e.g. stop-loss, RSI, spread" aria-label="Search tutorials">
      <button class="gd-b" id="gdAll" hidden>All sections</button><button class="gd-b ghost" data-close>Close</button></div>
    <p class="disc">${finished} of ${total} topics done. Each tutorial highlights the part of the app it explains; you can click around while it runs. They explain how the app works and what its numbers mean; they are not investment advice.</p>
    <div id="gdList"></div></div>`;
  m.addEventListener('click', e => {
    if (e.target === m || e.target.closest('[data-close]')) return closeCenter();
    if (e.target.closest('#gdAll')){ only = null; m.querySelector('h2').textContent = 'Learn Pulse'; return renderCenter(); }
    const b = e.target.closest('[data-start]'); if (!b) return;
    const [k, i] = b.dataset.start.split(':'), g = GUIDES.find(x => x.key === k);
    start(g, i === 'all' ? fullOf(g) : Object.assign(g.tuts[+i], {id: tid(g, +i)}));
  });
  // Keep keyboard focus inside the open dialog: Tab from the last control wraps to the first, and back.
  m.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const f = [...m.querySelectorAll('button:not([hidden]),input')].filter(x => x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]){ e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]){ e.preventDefault(); f[0].focus(); }
  });
  const opener = document.activeElement;
  m._opener = opener;
  document.body.append(m);
  m.querySelector('#gdFind').addEventListener('input', e => { query = e.target.value; renderCenter(); });
  renderCenter();
  m.querySelector('#gdFind').focus();
}
function closeCenter(){ const m = $('#gdModal'); if (!m) return; m.remove(); if (m._opener?.isConnected) m._opener.focus({preventScroll: true}); }
GUIDES.forEach(g => g.tuts.forEach((t, i) => { t.id = tid(g, i); }));

/* The Guide buttons, the Learn button and the first-visit card are set up by index.html, which loads this file
   only when one of them is pressed. */

function progress(){
  let n = 0, total = 0, next = null;
  for (const g of GUIDES) g.tuts.forEach((t, i) => { total++; if (done[tid(g, i)]) n++; else if (!next) next = {key: g.key, i, title: t.title, section: g.title}; });
  return {done: n, total, next};
}
function resetProgress(){ for (const k of Object.keys(done)) delete done[k]; store.set('ap.guideDone', done); }
return {progress, reset: resetProgress, open: openCenter, start: (k, i) => { const g = GUIDES.find(x => x.key === k); if (g) start(g, i === 'all' ? fullOf(g) : g.tuts[i || 0]); }, guides: GUIDES};
};
