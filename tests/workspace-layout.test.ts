import assert from 'node:assert/strict';
import {test} from 'node:test';
import {orderedItems} from '../web/OrderedItems.js';
import {reorder} from '../web/LayoutTools.js';
import {readWidths} from '../web/DataTable.js';
import {parseTileSizes} from '../web/AnalyticsTile.js';

test('moving a visible header keeps hidden columns in their slots and leaves the source untouched',()=>{
 const all=['title','price','status','deadline'];
 const visible=['title','status','deadline'];
 const result=reorder(all,visible,'deadline','title');
 assert.deepEqual(result,['deadline','price','title','status']);
 assert.deepEqual(all,['title','price','status','deadline']);
 assert.deepEqual(reorder(result,['deadline','title','status'],'deadline','status'),all);
});

test('hidden weekly blocks and removed columns do not corrupt restored layouts',()=>{
 assert.deepEqual(orderedItems(['person','today','late'],'late,removed,late,person'),['late','person','today']);
 const blocks=['morning','week','team'];
 assert.deepEqual(reorder(blocks,['morning','team'],'team','morning'),['team','week','morning']);
 assert.deepEqual(reorder(blocks,['morning','team'],'week','team'),blocks);
});

test('stale or invalid saved sizes cannot hide columns or collapse analytics',()=>{
 assert.deepEqual(readWidths('bad'),{});
 assert.deepEqual(readWidths('{"a":12,"b":114,"c":650,"d":92.4}'),{b:114});
 assert.deepEqual(readWidths('{"today":209,"late":311}',210,520),{late:311});
 assert.deepEqual(parseTileSizes('null'),{});
 const tiles=parseTileSizes('{"review":{"span":0,"height":-1},"teams":{"span":6,"height":312}}');
 assert.equal(tiles.review.span,undefined);
 assert.equal(tiles.review.height,undefined);
 assert.deepEqual(tiles.teams,{span:6,height:312});
});
