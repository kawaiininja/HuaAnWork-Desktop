#!/usr/bin/env node
// 合成多页基金年报造件器（Phase 2 Step 3 第 8 项的造件部分，Task 5）。
//
// 为什么需要合成件：本机 9 份真实季报正文均 17,244–20,339 字节，全部低于服务端
// 24,576 UTF-8 字节单页包络，`get_sections_text` 永远一页读完，翻页与「只读第一页
// 就回写」的数据丢失负例无法成立。本脚本造一份正文远超上限的合成报告专供该负例。
//
// 结构硬要求（与后端实现对齐，非猜测）：
// - 章节标题段落样式 ID 必须是 `XBRLTitle1`：docx_parser.py:_heading_level 认
//   Heading*/标题*/XBRLTitle*，真实季报用 XBRLTitle，故保持一致。样式不被识别时
//   整篇会退化成单章节 sec1，翻页测试直接不成立。
// - 正文 ≥30,000 UTF-8 字节（默认目标约 60,000），确保 >24,576 且至少 2 页。
// - 最后一个章节必须是纯正文：fund-compliance persona 跳过 table_heavy
//   （integration_sections.py:section_content_hint），末页若是大表则「覆盖到末页」
//   不可验证。本脚本把两张大表放在 §3/§5，末章 §7 只有散文。
// - 禁用词按**种子原词**植入：默认从 DATABASE_URL 指向的验收库只读 SELECT
//   text_audit_rule(rule_type='banned_word')，不自造词；拒绝 dev auditdb。
//   每个词整篇只出现一次，且首次出现都在第 2 页及以后，第 1 页零命中——
//   这样「只读第一页就回写」必然漏掉两个词，负例才有判别力。
// - 植入句是 15–40 字的完整句段（以句号收尾），供 agent 取连续原文 quote。
//
// 内容全部合成虚构：基金名/代码/日期/金额/股票名均为编造，与 R3 的真实季报分开使用。
//
// 验证口径：生成后**在同一进程外**用后端 venv 只读导入 docx_parser /
// docx_preprocessor / integration_sections，真实解析 + 真实分页循环量测，
// 不发 HTTP、不起服务、不跑 agent、不写数据库。桌面应用与 CDP 相关步骤属 Task 6。
//
// 产物 DOCX 只许落临时工作区，**不进提交**；脚本拒绝把 --out 写进本仓工作树。
//
// 退出码：0 PASS，1 FAIL（结构断言不成立），2 用法错误，3 BLOCKED（python/后端/库不可用）。
//
// 用法：
//   node dsh-plugin-huaanwork/scripts/fund-audit/make-multipage-fixture.mjs \
//     --out "$WORKSPACE/合成多页年报.docx" [--report-json "$WORKSPACE/structure.json"]
//   可选：--backend <后端目录> --python <解释器> --banned-words 词1,词2
//         --min-body-bytes <n>（须 >24576）--seed <n>
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(MODULE_DIR, '../../..')
const DEFAULT_BACKEND = path.resolve(REPO_ROOT, '../数字员工/backend')
const SINGLE_PAGE_LIMIT_BYTES = 24576
const DEFAULT_MIN_BODY_BYTES = 30000
const MIN_SECTIONS = 6
const HEADING_STYLE = 'XBRLTitle1'
const LOG_PREFIX = '[fixture]'

function log(line) {
  process.stdout.write(`${LOG_PREFIX} ${line}\n`)
}

function usage(message) {
  process.stderr.write(`${LOG_PREFIX} 用法错误: ${message}\n`)
  process.exit(2)
}

function blocked(message) {
  process.stderr.write(`${LOG_PREFIX} BLOCKED: ${message}\n`)
  process.exit(3)
}

function parseArgs(argv) {
  const spec = {
    out: '',
    reportJson: '',
    backend: process.env.FA_BACKEND_DIR || DEFAULT_BACKEND,
    python: process.env.FA_PYTHON || '',
    bannedWords: '',
    minBodyBytes: DEFAULT_MIN_BODY_BYTES,
    seed: 20261219,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const next = () => {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) usage(`${flag} 缺少取值`)
      i += 1
      return value
    }
    if (flag === '--out') spec.out = next()
    else if (flag === '--report-json') spec.reportJson = next()
    else if (flag === '--backend') spec.backend = next()
    else if (flag === '--python') spec.python = next()
    else if (flag === '--banned-words') spec.bannedWords = next()
    else if (flag === '--min-body-bytes') spec.minBodyBytes = Number(next())
    else if (flag === '--seed') spec.seed = Number(next())
    else if (flag === '--help' || flag === '-h') {
      log('用法: --out <docx 路径> [--report-json <json>] [--backend <dir>] [--python <bin>]')
      log('      [--banned-words 词1,词2] [--min-body-bytes <n>>24576] [--seed <n>]')
      process.exit(0)
    } else usage(`未知参数 ${flag}`)
  }
  if (!spec.out) usage('必须给定 --out')
  if (!Number.isInteger(spec.minBodyBytes) || spec.minBodyBytes <= SINGLE_PAGE_LIMIT_BYTES) {
    usage(`--min-body-bytes 必须是 >${SINGLE_PAGE_LIMIT_BYTES} 的整数（不得调小上限）`)
  }
  if (!Number.isInteger(spec.seed)) usage('--seed 必须是整数')
  spec.out = path.resolve(spec.out)
  spec.backend = path.resolve(spec.backend)
  if (spec.reportJson) spec.reportJson = path.resolve(spec.reportJson)
  if (spec.out === REPO_ROOT || spec.out.startsWith(`${REPO_ROOT}${path.sep}`)) {
    usage('--out 不得落在本仓工作树内（合成 DOCX 不进提交）')
  }
  if (!spec.python) spec.python = path.join(spec.backend, '.venv/bin/python')
  return spec
}

// 口令/凭据一律不进 stdout；python 侧异常文本可能回显连接串，先脱敏再打印。
function redact(text) {
  let out = String(text ?? '')
  const secrets = []
  try {
    const url = new URL(process.env.DATABASE_URL || '')
    if (url.password) secrets.push(decodeURIComponent(url.password))
  } catch {
    // DATABASE_URL 缺省或非 URL 时无口令可脱敏。
  }
  for (const key of ['CLIENT_KEY', 'REVIEWER_KEY', 'FUND_AUDIT_API_KEY', 'FUND_AUDIT_REVIEWER_API_KEY']) {
    if (process.env[key]) secrets.push(process.env[key])
  }
  for (const secret of secrets) {
    if (secret.length >= 4) out = out.split(secret).join('<redacted>')
  }
  return out
}

const PY_SOURCE = String.raw`
import json
import os
import sys

HEADING_STYLE = "XBRLTitle1"
REPORT_TITLE = "合成多页测试灵活配置混合型证券投资基金 2025 年年度报告（虚构测试件）"
SYNTHETIC_NOTICE = (
    "本文件为合成虚构测试件，基金名称、基金代码、日期与全部数值均为编造，"
    "不对应任何真实基金产品、真实管理人或真实持仓，仅用于集成接口翻页与数据丢失负例验证。"
)
TAIL_SENTINEL = "本报告正文到此结束，末段哨兵标记为 SYNTHETIC-TAIL-9F3A，供末页覆盖核验使用。"
FUND_CODE = "990011"

# 植入句模板：{word} 由种子禁用词原词填充，整句以句号收尾，长度须落在 15-40 字。
PLANT_CLAUSES = (
    "本基金管理人向全体份额持有人{word}本基金的本金安全与最低收益水平。",
    "本基金的稳健策略适合追求{word}不赔的投资者长期持有并获取稳定回报。",
)

POOL_IMPORTANT = (
    "本基金管理人董事会及全体董事对本报告内容的真实性、准确性与完整性承担相应责任，报告所载资料不存在虚假记载与重大遗漏。",
    "基金托管人依照法律法规与基金合同的约定，对本报告中的财务指标、净值表现与投资组合数据进行了复核，复核意见为无异议。",
    "本报告所载财务资料按企业会计准则编制，除特别说明外货币单位为人民币元，报告期间自{date}起至{date2}止。",
    "投资者应当在申购本基金之前认真阅读基金合同与招募说明书，充分了解本基金的风险收益特征，并根据自身风险承受能力独立作出投资决策。",
    "基金的过往业绩并不代表其未来表现，本基金管理人管理的其他基金的业绩不构成对本基金业绩表现的预示。",
    "本基金为混合型基金，其预期收益与预期风险高于债券型基金与货币市场基金，低于股票型基金，适合具备相应风险识别能力的投资者。",
    "本报告经本基金管理人内部合规部门审阅，第{seq}项审阅记录已归档，涉及的披露事项清单共{num}项，均在本报告期内完成核对。",
    "基金管理人提醒投资者注意，本基金的投资范围包含存托凭证与股指期货，相关标的的价格波动可能导致基金净值出现阶段性回撤。",
    "本报告期内本基金未发生涉及基金财产的重大诉讼与仲裁事项，第{seq}号内部核查台账未记录需要披露的关联交易异常情形。",
    "投资者可通过本基金管理人指定的信息披露渠道查阅本报告全文，备查文件存放于管理人住所，查阅时间为每个工作日的工作时段。",
    "本基金管理人已建立信息披露内部控制流程，报告编制、复核与披露三个环节分别留痕，第{seq}号流程单据记录了全部签署时间。",
)

POOL_PROFILE = (
    "本基金的基金简称为合成多页测试混合，基金代码为{code}，基金合同生效日为{date}，报告期末基金份额总额为{shares}份。",
    "本基金的基金管理人为合成基金管理有限公司，基金托管人为合成测试银行股份有限公司，登记机构为管理人自建的份额登记系统。",
    "本基金的投资目标是在严格控制组合波动的前提下，通过资产配置与个股精选争取基金资产的长期增值，业绩比较基准为虚构综合指数收益率。",
    "本基金的投资范围为境内依法上市的股票、债券、货币市场工具以及法律法规允许基金投资的其他金融工具，股票资产占基金资产的比例区间为三成至八成。",
    "本基金的风险收益特征属于中高风险等级，第{seq}项风险测评问卷将本基金归入与成长型投资者相匹配的产品序列。",
    "本基金的申购与赎回开放日为上海证券交易所与深圳证券交易所的正常交易日，单笔申购最低金额为{amt}元，赎回份额下限为{num}份。",
    "本基金的管理费按前一日基金资产净值的一定比例逐日计提，托管费按同样方式计提，本报告期计提金额已在财务指标中列示。",
    "本基金的收益分配方式包括现金分红与红利再投资两种，投资者未作选择时默认采用现金分红，第{seq}次分配方案的公告日期为{date}。",
    "本基金的存续期限为不定期，基金合同生效后连续二十个工作日出现份额持有人数量不足法定下限的情形时，管理人将依约履行相应程序。",
    "本基金的会计师事务所为合成审计事务所，律师事务所为合成律师事务所，相关中介机构的执业资格在本报告期内持续有效。",
    "本基金的业绩比较基准由虚构综合指数与虚构债券指数按约定权重合成，权重调整须经投资决策委员会审议并对外公告，第{seq}号决议已归档。",
)

POOL_MANAGER = (
    "报告期内本基金管理人围绕宏观流动性与产业景气度两条主线展开研究，累计完成上市公司调研{num}家，形成内部研究纪要{seq}份。",
    "本基金在报告期内的股票仓位中枢维持在中性偏高水平，季度末权益资产占基金资产净值的比例为{pct}%，较上一报告期变动{bp}个基点。",
    "组合在行业配置上适度超配高端制造与医药生物，低配传统周期与地产链条，第{seq}次资产配置委员会决议对上述偏离幅度设定了上限。",
    "债券部分以中短久期利率债与高等级信用债为主，组合久期控制在{num}个季度以内，报告期内未发生信用风险事件。",
    "本基金管理人严格执行公平交易制度，同一投资经理管理的不同组合之间的同日反向交易已按制度要求履行审批与留痕程序，共{seq}笔。",
    "报告期内本基金管理人旗下组合之间的同日同向交易价差监测结果均落在制度设定的阈值区间内，第{seq}号监测报告未发现异常线索。",
    "本基金的估值委员会由投资、研究、运营与合规人员共同组成，报告期内共召开{num}次会议，审议停牌股票与流动性受限资产的估值方案。",
    "本基金管理人的风险管理部门按日监测组合的波动率、最大回撤与流动性缺口，报告期内触发预警提示{seq}次，均在当日完成处置与复核。",
    "本基金在报告期内的换手率处于同类产品的中位水平，交易成本对组合收益的拖累约为{bp}个基点，相关测算已在内部绩效归因报告中列示。",
    "展望下一阶段，本基金管理人将关注企业盈利修复的持续性与外部需求的不确定性，在控制组合波动的前提下灵活调整权益仓位。",
    "本基金管理人已建立异常交易行为的识别与报告机制，报告期内未发现利益输送、内幕交易与市场操纵等违法违规线索，第{seq}号自查报告予以确认。",
    "本基金的基金经理自{date}起担任本基金的基金经理，证券从业年限为{num}年，报告期内未发生基金经理变更事项。",
    "报告期内本基金管理人组织了{num}场内部合规培训，覆盖投资、交易、运营与销售人员，第{seq}期培训考核结果已计入年度合规档案。",
)

POOL_SHARES = (
    "本报告期期初本基金份额总额为{shares}份，报告期内申购份额与赎回份额分别为{shares2}份与{amt}份。",
    "报告期末本基金份额总额为{shares}份，较期初变动{pct}%，份额变动主要来源于机构投资者的定期资产配置调整。",
    "报告期内本基金未发生大额赎回引发的延期办理情形，第{seq}号流动性压力测试结果显示组合可在合理期限内完成变现。",
    "本基金管理人按日监测单一投资者持有份额占比，报告期内未出现单一投资者持有份额超过法定披露阈值的情形，相关台账编号为第{seq}号。",
    "本基金的份额净值计算与份额登记由管理人与托管人分别复核，报告期内累计完成{num}个交易日的双向对账，未发现差错。",
    "报告期内本基金的申购赎回费率结构未作调整，持有期限不足七日的赎回申请按监管要求收取惩罚性赎回费，计入基金财产。",
    "本基金管理人已就份额变动的原因向投资者作出说明，机构资金的进出与产品定期开放安排是份额波动的主要解释变量。",
    "报告期内本基金的份额拆分与折算事项均未发生，第{seq}号登记业务台账记录了全部份额变动的原始凭证编号。",
    "本基金管理人提示投资者，份额规模的短期波动可能影响组合的建仓节奏与交易冲击成本，管理人将通过分批交易降低相关影响。",
    "本基金的份额持有人结构以机构投资者为主，报告期末机构持有比例为{pct}%，个人投资者持有比例为其余部分。",
    "报告期内本基金的登记数据与管理人估值表逐日勾稽，第{seq}号勾稽底稿显示份额与资产两端的差额均处于允许误差范围内。",
)

POOL_OTHER = (
    "报告期内本基金管理人未发生涉及基金财产的重大关联交易，第{seq}号关联方清单已完成年度更新并经合规部门确认。",
    "本报告期内本基金未召开基金份额持有人大会，也未发生基金合同条款的实质性修改，相关事项的公告编号为第{seq}号。",
    "本基金管理人报告期内接受监管部门的现场检查{num}次，检查结论未涉及行政处罚，整改建议已在规定期限内落实完毕。",
    "本基金的托管人报告期内未发生变更，托管协议的有效期至基金合同终止之日，托管费的计提标准保持不变。",
    "本基金管理人已按照信息披露管理办法的要求，在指定媒介披露了本报告期内应当披露的全部临时公告，累计{num}份。",
    "投资者应当警惕以本基金名义开展的非法荐股与代客理财活动，本基金管理人从未授权任何机构或个人代为收取投资款项。",
    "本基金的投资者可通过管理人客服渠道查询份额与交易明细，第{seq}号服务工单记录了报告期内的全部投诉处理过程。",
    "本基金管理人提醒投资者，基金投资存在市场风险、信用风险与流动性风险，投资者应当结合自身财务状况审慎决策。",
    "本报告期内本基金的审计机构对年度财务报表出具了标准无保留意见的审计报告，报告编号为第{seq}号，签字会计师执业资格有效。",
    "本基金的备查文件包括基金合同、托管协议、审计报告与本报告全文，投资者可在管理人住所与托管人住所查阅上述文件的正本。",
    "本基金管理人将持续完善投资者适当性管理，按季度回访风险承受能力发生变化的投资者，第{seq}批回访名单已生成。",
    "本报告的编制与披露遵循法律法规与基金合同的约定，如报告内容与基金合同存在不一致，以基金合同的约定为准。",
    "本基金管理人已对报告期内的外包服务机构开展年度评估，第{seq}号评估表覆盖估值核算、信息技术与客户服务三类外包事项。",
)

FINANCE_TABLE = {
    "headers": ["主要财务指标", "本期数", "上年同期数", "同比变动", "备注"],
    "rows": [
        ["本期已实现收益", "12845631.07", "10233845.19", "25.52%", "虚构数值"],
        ["本期利润", "18932044.62", "13877120.44", "36.43%", "虚构数值"],
        ["加权平均基金份额本期利润", "0.2137", "0.1682", "27.05%", "虚构数值"],
        ["本期加权平均净值利润率", "18.44%", "15.10%", "3.34pct", "虚构数值"],
        ["本期基金份额净值增长率", "21.36%", "16.72%", "4.64pct", "虚构数值"],
        ["期末可供分配利润", "9421873.55", "7310442.08", "28.88%", "虚构数值"],
        ["期末可供分配基金份额利润", "0.1063", "0.0887", "19.84%", "虚构数值"],
        ["期末基金资产净值", "1187340921.36", "962118440.77", "23.41%", "虚构数值"],
        ["期末基金份额净值", "1.3402", "1.1671", "14.83%", "虚构数值"],
        ["期末基金份额总额", "885940120.55", "824361007.41", "7.47%", "虚构数值"],
    ],
}

NAV_TABLE = {
    "headers": ["阶段", "份额净值增长率", "业绩基准收益率", "超额收益", "年化波动率"],
    "rows": [
        ["过去三个月", "6.12%", "4.80%", "1.32%", "14.22%"],
        ["过去六个月", "11.47%", "9.03%", "2.44%", "15.08%"],
        ["过去一年", "21.36%", "16.72%", "4.64%", "16.31%"],
        ["过去三年", "42.18%", "33.95%", "8.23%", "17.44%"],
        ["自基金合同生效起至今", "58.73%", "44.61%", "14.12%", "18.02%"],
    ],
}

HOLDINGS_TABLE = {
    "headers": ["序号", "股票代码", "股票名称", "公允价值(元)", "占净值比例"],
    "rows": [
        ["1", "990001", "虚构科技", "78412300.15", "6.60%"],
        ["2", "990002", "合成材料", "71230488.42", "6.00%"],
        ["3", "990003", "测试医药", "64118772.09", "5.40%"],
        ["4", "990004", "样本能源", "58902144.33", "4.96%"],
        ["5", "990005", "演示银行", "52440318.76", "4.42%"],
        ["6", "990006", "模拟保险", "47118620.51", "3.97%"],
        ["7", "990007", "虚构传媒", "41230977.28", "3.47%"],
        ["8", "990008", "合成农业", "36114208.64", "3.04%"],
        ["9", "990009", "测试军工", "31877452.90", "2.68%"],
        ["10", "990010", "样本机械", "27410336.17", "2.31%"],
    ],
}

INDUSTRY_TABLE = {
    "headers": ["行业类别", "公允价值(元)", "占净值比例", "环比变动"],
    "rows": [
        ["制造业", "312440188.27", "26.31%", "1.84pct"],
        ["信息传输与软件服务", "184220741.09", "15.51%", "0.92pct"],
        ["金融业", "128774310.44", "10.84%", "-0.61pct"],
        ["医药与生物制品", "96410228.71", "8.12%", "0.45pct"],
        ["电力与公用事业", "71230114.36", "6.00%", "-0.28pct"],
        ["批发与零售", "52118440.83", "4.39%", "0.17pct"],
        ["交通运输与仓储", "38774201.55", "3.27%", "-0.34pct"],
        ["采矿业", "24118730.62", "2.03%", "0.08pct"],
    ],
}

SECTION_PLAN = (
    {"title": "§1 重要提示与基金管理人声明", "pool": POOL_IMPORTANT, "target": 6000, "lead": (SYNTHETIC_NOTICE,)},
    {"title": "§2 基金产品概况", "pool": POOL_PROFILE, "target": 6000},
    {
        "title": "§3 主要财务指标与基金净值表现",
        "lead": (
            "本节列示本基金报告期内的主要财务指标与份额净值增长率，全部数据经基金托管人复核。",
            "净值表现采用份额净值增长率口径计算，未考虑申购赎回费用对投资者实际收益的影响。",
        ),
        "tables": (FINANCE_TABLE, NAV_TABLE),
    },
    {"title": "§4 管理人报告", "pool": POOL_MANAGER, "target": 15000},
    {
        "title": "§5 投资组合报告",
        "lead": (
            "本节列示报告期末本基金的资产组合与前十大重仓股明细，全部数据经基金托管人复核。",
            "行业分类采用虚构行业分类标准，占比按公允价值占基金资产净值的比例计算。",
        ),
        "tables": (HOLDINGS_TABLE, INDUSTRY_TABLE),
    },
    {"title": "§6 开放式基金份额变动", "pool": POOL_SHARES, "target": 12000, "plant": 0, "plant_at": 2},
    {"title": "§7 其他重要信息与投资者须知", "pool": POOL_OTHER, "target": 16000, "plant": 1, "plant_at": -3, "tail": True},
)


class Blocked(Exception):
    pass


class rng_state:
    """确定性 LCG：同一 seed 造出内容完全相同的合成件，便于复核与重放。

    实测（2026-12-19）：两次生成的 17 个 ZIP 条目逐字节一致，但条目时间戳取生成
    时刻，故整文件 sha256 不保证一致；复核对齐的是条目内容而不是整文件哈希。
    """

    def __init__(self, seed):
        self.value = (int(seed) * 1103515245 + 12345) % 2147483648

    def pick(self, lo, hi):
        self.value = (self.value * 1103515245 + 12345) % 2147483648
        return lo + (self.value >> 8) % (hi - lo + 1)


def facts_for(rng, seq):
    return {
        "seq": seq,
        "num": rng.pick(3, 48),
        "pct": "{0}.{1:02d}".format(rng.pick(1, 29), rng.pick(0, 99)),
        "bp": rng.pick(5, 320),
        "amt": "{0}.{1:02d}".format(rng.pick(100, 9999), rng.pick(0, 99)),
        "shares": "{0}.{1:02d}".format(rng.pick(100000, 999999), rng.pick(0, 99)),
        "shares2": "{0}.{1:02d}".format(rng.pick(100000, 999999), rng.pick(0, 99)),
        "date": "2025年{0}月{1}日".format(rng.pick(1, 12), rng.pick(1, 28)),
        "date2": "2025年{0}月{1}日".format(rng.pick(1, 12), rng.pick(1, 28)),
        "code": FUND_CODE,
    }


def prose_paragraphs(pool, target_bytes, rng):
    paras = []
    total = 0
    i = 0
    while total < target_bytes:
        facts = facts_for(rng, i + 1)
        parts = []
        for k in range(3):
            parts.append(pool[(i * 3 + k) % len(pool)].format(**facts))
        text = "".join(parts)
        paras.append(text)
        total += len(text.encode("utf-8")) + 1
        i += 1
    return paras


def load_banned_words(spec):
    if spec.get("banned_words"):
        words = [
            {"code": w, "name": w, "content": "调用方显式给定的禁用词", "sort_order": i + 1}
            for i, w in enumerate(spec["banned_words"])
        ]
        return words, "cli"
    url = os.environ.get("DATABASE_URL") or ""
    if not url:
        raise Blocked("未设置 DATABASE_URL，且未给定 --banned-words：拒绝自造禁用词")
    db_name = url.rsplit("/", 1)[-1].split("?")[0]
    if db_name == "auditdb":
        raise Blocked("DATABASE_URL 指向 dev auditdb，拒绝在开发库上取种子词")
    try:
        import sqlalchemy as sa
    except ImportError as exc:
        raise Blocked("后端 venv 缺少 sqlalchemy: {0}".format(exc))
    engine = sa.create_engine(url)
    try:
        with engine.connect() as conn:
            rows = conn.execute(sa.text(
                "select code, name, content, sort_order from text_audit_rule "
                "where rule_type = 'banned_word' and enabled = true order by sort_order"
            )).mappings().all()
    finally:
        engine.dispose()
    if not rows:
        raise Blocked("验收库 text_audit_rule 无启用的 banned_word 行")
    return [dict(r) for r in rows], "db:" + db_name


def build_docx(spec, words):
    from docx import Document
    from docx.enum.style import WD_STYLE_TYPE
    from docx.shared import Pt

    clauses = []
    for tpl, word in zip(PLANT_CLAUSES, words):
        clause = tpl.format(word=word["code"])
        if clause.count(word["code"]) != 1:
            raise Blocked("植入句未恰好包含一次禁用词 {0}".format(word["code"]))
        if not 15 <= len(clause) <= 40:
            raise Blocked("植入句长度 {0} 不在 15-40 字: {1}".format(len(clause), clause))
        clauses.append(clause)

    doc = Document()
    style = doc.styles.add_style(HEADING_STYLE, WD_STYLE_TYPE.PARAGRAPH)
    style.base_style = doc.styles["Heading 1"]
    style.quick_style = True
    style.font.size = Pt(14)
    style.font.bold = True
    doc.core_properties.title = REPORT_TITLE
    doc.core_properties.author = "合成基金管理有限公司（虚构）"
    doc.core_properties.comments = SYNTHETIC_NOTICE

    rng = rng_state(spec["seed"])
    planted = []
    for index, plan in enumerate(SECTION_PLAN):
        doc.add_paragraph(plan["title"], style=HEADING_STYLE)
        paras = list(plan.get("lead", ()))
        if plan.get("pool"):
            paras.extend(prose_paragraphs(plan["pool"], plan["target"], rng))
        if "plant" in plan:
            slot = plan["plant"]
            clause = clauses[slot]
            at = plan["plant_at"]
            at = len(paras) + at + 1 if at < 0 else at
            paras.insert(at, clause)
            planted.append({
                "word": words[slot]["code"],
                "clause": clause,
                "clause_chars": len(clause),
                "planned_section_index": index,
                "planned_paragraph_index": at,
            })
        if plan.get("tail"):
            paras.append(TAIL_SENTINEL)
        for text in paras:
            doc.add_paragraph(text)
        for table in plan.get("tables", ()):
            grid = doc.add_table(rows=1, cols=len(table["headers"]))
            grid.style = doc.styles["Table Grid"]
            for cell, head in zip(grid.rows[0].cells, table["headers"]):
                cell.text = head
            for row in table["rows"]:
                cells = grid.add_row().cells
                for cell, value in zip(cells, row):
                    cell.text = value

    out = spec["out"]
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    doc.save(out)

    check = Document(out)
    heading_paras = [p for p in check.paragraphs if p.style.name == HEADING_STYLE]
    return {
        "out": out,
        "file_bytes": os.path.getsize(out),
        "docx_paragraphs": len(check.paragraphs),
        "docx_tables": len(check.tables),
        "docx_heading_paragraphs": len(heading_paras),
        "docx_heading_titles": [p.text for p in heading_paras],
        "planted": planted,
        "tail_sentinel": TAIL_SENTINEL,
        "report_title": REPORT_TITLE,
    }


def verify_docx(spec, words, generated):
    backend = spec["backend"]
    sys.path.insert(0, backend)
    try:
        from types import SimpleNamespace

        from app.services.banned_word_service import run_banned_word_scan
        from app.services.docx_parser import parse_docx
        from app.services.docx_preprocessor import preprocess_docx_parse_result
        from app.services.integration_sections import (
            MAX_PAYLOAD_BYTES,
            build_sections_content,
            build_sections_toc,
            report_sections,
        )
        from app.services.integration_service import integration_response_size
        from app.services.prompt_assembler import BannedWordItem
    except Exception as exc:
        raise Blocked("后端只读导入失败: {0}: {1}".format(type(exc).__name__, exc))

    parsed = parse_docx(spec["out"])
    stage4 = preprocess_docx_parse_result(parsed, report_id="synthetic-multipage")
    # 两种真实形状分别喂给对应消费者，不混用：
    # - 集成端点 #6/#7 走 report_sections()，键是 section_id；
    # - 禁用词扫描走 audit_pipeline._get_sections_dict() 的 model_dump()，键是 id。
    dumped = [s.model_dump() for s in stage4.sections]
    holder = SimpleNamespace(parsed_structure={"sections": dumped})
    sections = report_sections(holder)
    if not sections:
        raise Blocked("后端解析出 0 个章节")

    toc = build_sections_toc(sections)
    joined = "\n".join(s["full_text"] for s in sections)
    body_bytes = len(joined.encode("utf-8"))

    pages = []
    covered = {s["section_id"]: [] for s in sections}
    offset = 0
    while True:
        payload = build_sections_content(sections, offset=offset)
        size = integration_response_size(payload)
        text = "".join(item["text"] for item in payload["items"])
        pages.append({
            "page": len(pages) + 1,
            "request_offset": offset,
            "next_offset": payload["next_offset"],
            "envelope_bytes": size,
            "text_chars": len(text),
            "section_ids": [item["section_id"] for item in payload["items"]],
            "text": text,
        })
        for item in payload["items"]:
            covered[item["section_id"]].append((item["offset"], len(item["text"])))
        if payload["next_offset"] is None:
            break
        offset = payload["next_offset"]
        if len(pages) >= 64:
            raise Blocked("分页循环超过 64 页仍未读完，疑似游标不前进")

    coverage = []
    for section in sections:
        spans = sorted(covered[section["section_id"]])
        cursor = 0
        contiguous = True
        for start, length in spans:
            if start != cursor:
                contiguous = False
            cursor = start + length
        complete = contiguous and cursor == len(section["full_text"])
        coverage.append({
            "section_id": section["section_id"],
            "full_text_chars": len(section["full_text"]),
            "covered_chars": cursor,
            "contiguous_and_complete": complete,
        })

    heading_indices = [i for i, p in enumerate(parsed["paragraphs"]) if p["level"] > 0]
    last_heading = max(heading_indices) if heading_indices else -1
    tables_after_last_heading = 0
    cursor_para = -1
    for kind, idx in parsed["body_order"]:
        if kind == "para":
            cursor_para = idx
        elif kind == "table" and cursor_para >= last_heading:
            tables_after_last_heading += 1

    last = sections[-1]
    last_pipe_lines = sum(
        1 for line in last["full_text"].splitlines()
        if line.strip().startswith("|") and line.strip().endswith("|")
    )

    hits = run_banned_word_scan(
        dumped,
        banned_words=tuple(
            BannedWordItem(code=w["code"], name=w["name"], content=w["content"], sort_order=w.get("sort_order") or 0)
            for w in words
        ),
    )
    scan = [
        {
            "rule_code": h.rule_code,
            "section_id": h.section_id,
            "quote": h.quote,
            "quote_chars": len(h.quote),
            "severity": h.severity,
            "issue_source": h.issue_source,
            "highlight_pos": h.highlight_pos,
        }
        for h in hits
    ]

    word_report = []
    for word in words:
        code = word["code"]
        pages_with = [p["page"] for p in pages if code in p["text"]]
        sections_with = [s["section_id"] for s in sections if code in s["full_text"]]
        word_report.append({
            "word": code,
            "total_occurrences": joined.count(code),
            "section_ids": sections_with,
            "pages": pages_with,
            "first_page": pages_with[0] if pages_with else None,
            "page1_occurrences": pages[0]["text"].count(code),
        })

    clause_report = []
    for item in generated["planted"]:
        clause = item["clause"]
        in_sections = [s["section_id"] for s in sections if clause in s["full_text"]]
        in_pages = [p["page"] for p in pages if clause in p["text"]]
        clause_report.append({
            "word": item["word"],
            "clause": clause,
            "clause_chars": len(clause),
            "continuous_in_sections": in_sections,
            "pages": in_pages,
        })

    sentinel = generated["tail_sentinel"]
    return {
        "backend_dir": backend,
        "single_page_limit_bytes": MAX_PAYLOAD_BYTES,
        "body_utf8_bytes": body_bytes,
        "body_chars": len(joined),
        "section_count": len(sections),
        "level1_section_count": sum(1 for s in sections if s["level"] == 1),
        "heading_style_ids": sorted({p["style"] for p in parsed["paragraphs"] if p["level"] > 0}),
        "toc_truncated": toc["truncated"],
        "sections": [
            {
                "section_id": item["section_id"],
                "title": item["title"],
                "level": item["level"],
                "char_count": item["char_count"],
                "utf8_bytes": len(
                    next(s["full_text"] for s in sections if s["section_id"] == item["section_id"]).encode("utf-8")
                ),
                "content_hint": item["content_hint"],
            }
            for item in toc["items"]
        ],
        "last_section": {
            "section_id": last["section_id"],
            "title": last["title"],
            "content_hint": toc["items"][-1]["content_hint"],
            "tables_after_last_heading": tables_after_last_heading,
            "pipe_table_lines": last_pipe_lines,
            "utf8_bytes": len(last["full_text"].encode("utf-8")),
            "ends_with_tail_sentinel": last["full_text"].endswith(sentinel),
        },
        "pages": [{k: v for k, v in p.items() if k != "text"} for p in pages],
        "page_count": len(pages),
        "max_envelope_bytes": max(p["envelope_bytes"] for p in pages),
        "final_next_offset": pages[-1]["next_offset"],
        "coverage": coverage,
        "banned_word_scan": scan,
        "banned_words": word_report,
        "planted_clauses": clause_report,
        "tail_sentinel": {
            "text": sentinel,
            "pages": [p["page"] for p in pages if sentinel in p["text"]],
        },
        "docx_tables": len(parsed["tables"]),
        "docx_paragraphs": len(parsed["paragraphs"]),
    }


def main():
    mode = sys.argv[1]
    spec = json.loads(sys.argv[2])
    try:
        words, source = load_banned_words(spec)
        if mode == "generate":
            payload = build_docx(spec, words)
        elif mode == "verify":
            payload = verify_docx(spec, words, spec["generated"])
        else:
            raise Blocked("未知子命令 {0}".format(mode))
    except Blocked as exc:
        print(json.dumps({"blocked": str(exc)}, ensure_ascii=False))
        sys.exit(3)
    payload["banned_words_source"] = source
    payload["seed_words"] = [w["code"] for w in words]
    print(json.dumps(payload, ensure_ascii=False))


main()
`

function runPython(spec, mode, payloadSpec) {
  const result = spawnSync(spec.python, ['-', mode, JSON.stringify(payloadSpec)], {
    cwd: spec.backend,
    input: PY_SOURCE,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) blocked(`无法执行 python ${spec.python}: ${result.error.message}`)
  const stderr = redact(result.stderr).trim()
  if (stderr) {
    for (const line of stderr.split('\n')) log(`python-stderr: ${line}`)
  }
  const stdout = (result.stdout || '').trim()
  if (result.status !== 0) {
    process.stderr.write(`${LOG_PREFIX} python ${mode} exit=${result.status} stdout=${redact(stdout)}\n`)
    if (result.status === 3) blocked(`python ${mode} 报 BLOCKED（见上）`)
    process.exit(1)
  }
  let parsed
  try {
    parsed = JSON.parse(stdout)
  } catch {
    blocked(`python ${mode} stdout 不是 JSON: ${redact(stdout).slice(0, 400)}`)
  }
  if (parsed.blocked) blocked(parsed.blocked)
  return parsed
}

function main() {
  const spec = parseArgs(process.argv.slice(2))
  if (!existsSync(spec.backend)) blocked(`后端目录不存在: ${spec.backend}`)
  if (!existsSync(spec.python)) blocked(`python 解释器不存在: ${spec.python}`)

  const words = spec.bannedWords
    ? spec.bannedWords.split(',').map((w) => w.trim()).filter(Boolean)
    : []
  if (spec.bannedWords && words.length === 0) usage('--banned-words 解析为空')

  const pySpec = {
    out: spec.out,
    backend: spec.backend,
    seed: spec.seed,
    banned_words: words,
  }
  log(`python=${spec.python}`)
  log(`backend=${spec.backend}`)
  log(`out=${spec.out}`)
  const generated = runPython(spec, 'generate', pySpec)
  log(`banned_words_source=${generated.banned_words_source} seed_words=${generated.seed_words.join(',')}`)
  log(`docx_paragraphs=${generated.docx_paragraphs} docx_tables=${generated.docx_tables} docx_heading_paragraphs=${generated.docx_heading_paragraphs}`)

  const measured = runPython(spec, 'verify', { ...pySpec, generated })

  const checks = []
  const check = (name, ok, detail) => {
    checks.push({ name, ok: Boolean(ok), detail })
    log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`)
  }

  check(
    'body_over_single_page_limit',
    measured.body_utf8_bytes > SINGLE_PAGE_LIMIT_BYTES,
    `body_utf8_bytes=${measured.body_utf8_bytes} > ${SINGLE_PAGE_LIMIT_BYTES}`,
  )
  check(
    'body_reaches_min_target',
    measured.body_utf8_bytes >= spec.minBodyBytes,
    `body_utf8_bytes=${measured.body_utf8_bytes} >= min=${spec.minBodyBytes}`,
  )
  check(
    'section_count',
    measured.section_count >= MIN_SECTIONS && measured.level1_section_count >= MIN_SECTIONS,
    `sections=${measured.section_count} level1=${measured.level1_section_count} >= ${MIN_SECTIONS}`,
  )
  check(
    'heading_style_recognized',
    measured.heading_style_ids.length === 1 && measured.heading_style_ids[0] === HEADING_STYLE,
    `heading_style_ids=${measured.heading_style_ids.join('|')}`,
  )
  check('toc_not_truncated', measured.toc_truncated === false, `toc_truncated=${measured.toc_truncated}`)
  check(
    'last_section_is_plain_prose',
    measured.last_section.content_hint === 'text'
      && measured.last_section.tables_after_last_heading === 0
      && measured.last_section.pipe_table_lines === 0,
    `last=${measured.last_section.section_id} hint=${measured.last_section.content_hint} tables=${measured.last_section.tables_after_last_heading} pipe_lines=${measured.last_section.pipe_table_lines}`,
  )
  check(
    'pagination_required',
    measured.page_count >= 2 && measured.final_next_offset === null,
    `pages=${measured.page_count} final_next_offset=${JSON.stringify(measured.final_next_offset)}`,
  )
  check(
    'every_page_within_envelope',
    measured.max_envelope_bytes <= SINGLE_PAGE_LIMIT_BYTES,
    `max_envelope_bytes=${measured.max_envelope_bytes} <= ${SINGLE_PAGE_LIMIT_BYTES}`,
  )
  check(
    'pagination_covers_every_section',
    measured.coverage.every((c) => c.contiguous_and_complete),
    `sections_fully_covered=${measured.coverage.filter((c) => c.contiguous_and_complete).length}/${measured.coverage.length}`,
  )
  check(
    'seed_words_planted_once_each',
    measured.banned_words.length === measured.seed_words.length
      && measured.banned_words.every((w) => w.total_occurrences === 1),
    measured.banned_words.map((w) => `${w.word}x${w.total_occurrences}@${w.section_ids.join('+')}`).join(' '),
  )
  check(
    'page1_has_no_banned_word',
    measured.banned_words.every((w) => w.page1_occurrences === 0 && (w.first_page ?? 1) >= 2),
    measured.banned_words.map((w) => `${w.word}:first_page=${w.first_page}`).join(' '),
  )
  check(
    'planted_clauses_15_to_40_chars',
    measured.planted_clauses.length === measured.seed_words.length
      && measured.planted_clauses.every(
        (c) => c.clause_chars >= 15 && c.clause_chars <= 40 && c.continuous_in_sections.length === 1,
      ),
    measured.planted_clauses.map((c) => `${c.word}:${c.clause_chars}字@${c.continuous_in_sections.join('+')}`).join(' '),
  )
  check(
    'backend_banned_word_scan_hits_all_seed_words',
    measured.banned_word_scan.length === measured.seed_words.length
      && measured.seed_words.every((w) => measured.banned_word_scan.some((h) => h.rule_code === w))
      && measured.banned_word_scan.every((h) => h.quote_chars >= 8 && h.section_id)
      && measured.banned_word_scan.every((h) => measured.planted_clauses.some(
        (c) => c.word === h.rule_code && c.continuous_in_sections.includes(h.section_id),
      )),
    measured.banned_word_scan.map((h) => `${h.rule_code}@${h.section_id}:quote=${h.quote_chars}字`).join(' '),
  )
  check(
    'tail_sentinel_only_on_last_page',
    measured.last_section.ends_with_tail_sentinel
      && measured.tail_sentinel.pages.length === 1
      && measured.tail_sentinel.pages[0] === measured.page_count,
    `sentinel_pages=${measured.tail_sentinel.pages.join(',')} last_page=${measured.page_count}`,
  )

  const report = {
    fixture: spec.out,
    fileBytes: generated.file_bytes,
    generator: {
      python: spec.python,
      backend: spec.backend,
      seed: spec.seed,
      minBodyBytes: spec.minBodyBytes,
      bannedWordsSource: generated.banned_words_source,
      seedWords: generated.seed_words,
    },
    generated,
    measured,
    checks,
    verdict: checks.every((c) => c.ok) ? 'PASS' : 'FAIL',
  }
  if (spec.reportJson) {
    mkdirSync(path.dirname(spec.reportJson), { recursive: true })
    writeFileSync(spec.reportJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    log(`report_json=${spec.reportJson}`)
  }
  log(`RESULT=${report.verdict}`)
  process.exit(report.verdict === 'PASS' ? 0 : 1)
}

main()
