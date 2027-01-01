> 当前作品地址为 https://xiang-kou-jie-bo.netlify.app 。下方为历史部署记录。v39 的启动方式及核查范围见 [更新说明](v39.md)。

千里江山图按原提示词重建（2026-12-23）：临水村屋屋脊视觉线索、厚檐侧窗柱脚石基窄石院错缝湿暗石阶、岸线石嘴凹湾半浸岩石水草、桥柱绕流浅滩倒影、树群疏密、石青石绿赭色淡墨断续短皴、绢本云墨；约50秒自动漫游原画起镜→入画视差→绕屋遮挡接下游→沿江飞行绕山见峰→抬升回望，拖拽打断停手4秒恢复。复联大厦加贾维斯扫描重构环与20秒电影运镜。Blender短皴烘焙更新limestone贴图。npm test 123/123。

国内访问说明

现状：xiang-kou-jie-bo.vercel.app 在本机 Chrome 出现 ERR_CONNECTION_RESET。
这是 vercel.app 域名在国内被重置的常见现象，服务本身正常，
海外探活首页 200、/api/health 正常、千舆与高德均已配置。
评委在国内打开提交链接同样可能遇到重置，所以提交不能只给 vercel.app。

首选方案：自有域名绑到现有 Vercel 项目。
项目里加自定义域名后，访问走自有域名，不再走 vercel.app，
国内通常可以正常打开，现有部署和环境变量都不用动。
Vercel 账号下目前没有自有域名，需要先买一个或绑已有域名。
2026-12-21 凌晨查到的可注册域名和年价：
xiangkoujiebo.top 9 美元，xiangkoujiebo.com 11.9 美元，
xiang-kou-jie-bo.com 11.9 美元，xiangkou.top 14.99 美元。
买域名是付费动作，必须本人确认后才下单。
如果已有域名，在域名服务商处加 CNAME 指向 cname.vercel-dns.com，
再在 Vercel 项目 Domains 里添加该域名等待证书签发即可。
绑好后还要把新域名加进高德 JS Key 的域名白名单。

备选方案：Render 常驻服务。
仓库根目录已有 render.yaml，Start Command 为 node server/index.mjs，
健康检查 /api/health，环境变量在 Render 后台填
AMAP_WEB_KEY、AMAP_JS_KEY、AMAP_SECURITY_JS_CODE、QIANYU_API_KEY，
不要把密钥写进仓库。Render 免费档会休眠，首次打开要等冷启动，
且 onrender.com 在国内同样不保证可达，只能作备选，不能替代自有域名。
根目录另有 Dockerfile，Railway、Zeabur、Fly 等支持 Docker 的平台可直接用，
平台注入的 PORT 环境变量服务会自动读取。

提交口径：主链接给自有域名，vercel.app 作备份写在说明里，
源码 ZIP 里启动说明不变，评委本地也能 npm start 跑起来。
