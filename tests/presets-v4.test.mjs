import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../src/app2.css',import.meta.url),'utf8');
test('八城快捷地标准确唯一且可访问',()=>{
 const pairs=[['北京','故宫博物院'],['上海','外滩'],['广州','广州塔'],['深圳','世界之窗'],['杭州','西湖'],['苏州','拙政园'],['南京','中山陵'],['武汉','黄鹤楼']];
 const actual=[...html.matchAll(/class="preset-btn" data-kw="([^"]+)" data-city="([^"]+)"/g)].map(m=>[m[2],m[1]]);
 assert.deepEqual(actual,pairs);
 for(const [ct,kw] of pairs)assert.ok(html.includes(`aria-label="${ct} · ${kw}"`));
});
test('手机八城横滑可见不遮字',()=>{
 assert.match(css,/overflow-x:auto/);
});
