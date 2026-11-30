-- Run these in the Athena console: workgroup "snip", database "snip_analytics".
-- Always filter on dt (the day partition) so Athena only reads the days you need.

-- Clicks per link, last 7 days
SELECT code, count(*) AS clicks
FROM clicks
WHERE dt >= cast(current_date - interval '7' day AS varchar)
  AND status = 302
  AND device <> 'bot'
GROUP BY code
ORDER BY clicks DESC;

-- Clicks per day for one link
SELECT dt, count(*) AS clicks
FROM clicks
WHERE code = 'james' AND status = 302 AND device <> 'bot'
GROUP BY dt
ORDER BY dt;

-- Device / browser / OS breakdown for one link
SELECT device, browser, os, count(*) AS clicks
FROM clicks
WHERE code = 'james' AND status = 302
GROUP BY device, browser, os
ORDER BY clicks DESC;

-- Where clicks come from
SELECT coalesce(referrer, '(direct)') AS source, count(*) AS clicks
FROM clicks
WHERE code = 'james' AND status = 302 AND device <> 'bot'
GROUP BY 1
ORDER BY clicks DESC;

-- Busiest hours (Japan time)
SELECT hour(from_iso8601_timestamp(ts) AT TIME ZONE 'Asia/Tokyo') AS hour_jst, count(*) AS clicks
FROM clicks
WHERE status = 302 AND device <> 'bot'
GROUP BY 1
ORDER BY 1;

-- Broken links people are trying to open
SELECT code, count(*) AS attempts
FROM clicks
WHERE status = 404
GROUP BY code
ORDER BY attempts DESC;
