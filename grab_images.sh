#!/bin/bash
# grab_images.sh <product_url>
# Extracts all product images from a goofish item page via Chrome CDP
# Usage: bash grab_images.sh "https://www.goofish.com/item?id=xxx"

URL="$1"
if [ -z "$URL" ]; then echo "[]"; exit 0; fi

# Navigate to product page
agent-browser --cdp http://localhost:9222 open "$URL" --headers '{"User-Agent":"Mozilla/5.0"}' 2>/dev/null
sleep 2

# Inject src setter interceptor
INJECT='(()=>{window.__c=[];const d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src");Object.defineProperty(HTMLImageElement.prototype,"src",{get:function(){return d.get.call(this)},set:function(v){if(v&&v.includes("alicdn.com/bao"))window.__c.push(v);d.set.call(this,v)}});document.querySelectorAll("img[src*=\"alicdn.com/bao\"]").forEach(i=>{if(i.src)window.__c.push(i.src)});return"ok"})()'
B64=$(echo -n "$INJECT" | base64 -w0)
agent-browser --cdp http://localhost:9222 eval -b "$B64" 2>/dev/null

# Click carousel dots
for i in 0 1 2 3 4 5 6 7; do
  CLICK="(()=>{const dots=document.querySelectorAll('[class*=\"dot\"],[class*=\"indicator\"],[class*=\"thumbnail\"]');if(dots[$i])dots[$i].click();return'ok'})()"
  CB64=$(echo -n "$CLICK" | base64 -w0)
  agent-browser --cdp http://localhost:9222 eval -b "$CB64" 2>/dev/null
  sleep 0.3
done

# Collect xy_item URLs
COLLECT='(()=>{const u=(window.__c||[]).filter(x=>x.includes("xy_item"));const unique=[...new Set(u.map(x=>x.replace(/_\d+x.*$/,"")))];return JSON.stringify(unique)})()'
CB64=$(echo -n "$COLLECT" | base64 -w0)
agent-browser --cdp http://localhost:9222 eval -b "$CB64" 2>/dev/null
