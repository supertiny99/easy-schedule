<script setup lang="ts">
import { ref } from 'vue';
import {
  BookOpen,
  Rocket,
  BarChart3,
  Cog,
  RefreshCw,
  Calendar,
  Send,
  Package,
  HelpCircle,
  Lightbulb,
  Sparkles,
  Repeat,
  Building2,
  Target,
  Lock,
  Unlock,
  CheckCircle2,
  Briefcase,
  Edit3,
  Upload,
  Download,
  RotateCcw,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '../stores/workspace';

const store = useWorkspaceStore();
const activeTab = ref<'quickstart' | 'mechanisms' | 'status' | 'adjust' | 'calendar' | 'feishu' | 'backup' | 'faq'>('quickstart');

function navigateTo(view: any) {
  if (store.workspacePath) {
    store.navigate(view);
  } else {
    store.showToast('error', '请先创建或打开一个排班项目。');
  }
}
</script>

<template>
  <div class="guide-container">
    <div class="view-header">
      <div>
        <h1 style="display: flex; align-items: center; gap: 8px;">
          <BookOpen :size="20" style="color: #3b82f6;" />
          <span>Easy Schedule 使用指南</span>
        </h1>
        <p class="subtitle" style="margin-top: 4px; margin-bottom: 0;">
          了解系统排班原理、核心机制、操作流程与最佳实践。
        </p>
      </div>
      <div v-if="store.workspacePath" class="toolbar" style="margin-bottom: 0;">
        <button class="btn btn-primary" type="button" @click="store.navigate('dashboard')">
          返回工作区总览
        </button>
      </div>
    </div>

    <!-- 导航选项卡 -->
    <div class="guide-tabs">
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'quickstart' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'quickstart'"
      >
        <Rocket :size="14" />
        <span>快速上手</span>
      </button>
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'status' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'status'"
      >
        <BarChart3 :size="14" />
        <span>排班状态说明</span>
      </button>
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'mechanisms' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'mechanisms'"
      >
        <Cog :size="14" />
        <span>核心轮转原理</span>
      </button>
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'adjust' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'adjust'"
      >
        <RefreshCw :size="14" />
        <span>调班与顺延</span>
      </button>
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'calendar' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'calendar'"
      >
        <Calendar :size="14" />
        <span>节假日与日历</span>
      </button>
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'feishu' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'feishu'"
      >
        <Send :size="14" />
        <span>飞书集成</span>
      </button>
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'backup' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'backup'"
      >
        <Package :size="14" />
        <span>备份与交接</span>
      </button>
      <button
        class="guide-tab-btn"
        :class="{ active: activeTab === 'faq' }"
        type="button"
        style="display: inline-flex; align-items: center; gap: 6px;"
        @click="activeTab = 'faq'"
      >
        <HelpCircle :size="14" />
        <span>常见问题 FAQ</span>
      </button>
    </div>

    <!-- 1. 快速上手 -->
    <div v-if="activeTab === 'quickstart'" class="guide-content">
      <div class="card intro-card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <Lightbulb :size="18" style="color: #ca8a04;" />
          <span>排班核心四步法</span>
        </h2>
        <p>Easy Schedule 采用 <strong>“规则驱动 + 轮转接续”</strong> 的自动化排班理念，只需完成 4 步基础配置，即可长期稳定自动生成每月值班表：</p>
        
        <div class="steps-grid">
          <div class="step-card">
            <div class="step-num">1</div>
            <div class="step-body">
              <div class="step-title">录入人员名单</div>
              <div class="step-desc">在「人员」页添加员工或直接一键批量粘贴花名册。</div>
              <button v-if="store.workspacePath" class="btn btn-sm btn-link" type="button" @click="navigateTo('staff')">
                前往人员管理 →
              </button>
            </div>
          </div>

          <div class="step-card">
            <div class="step-num">2</div>
            <div class="step-body">
              <div class="step-title">建立轮转分组</div>
              <div class="step-desc">将人员分入各值班组，<strong>组内成员的排列顺序就是排班的轮转顺序</strong>。</div>
              <button v-if="store.workspacePath" class="btn btn-sm btn-link" type="button" @click="navigateTo('groups')">
                前往分组管理 →
              </button>
            </div>
          </div>

          <div class="step-card">
            <div class="step-num">3</div>
            <div class="step-body">
              <div class="step-title">设置排班模板与规则</div>
              <div class="step-desc">配置值班班次（如白班/夜班）以及对应日期类型（工作日/周末/法定节假日）的指派组。</div>
              <button v-if="store.workspacePath" class="btn btn-sm btn-link" type="button" @click="navigateTo('rules')">
                前往模板与规则 →
              </button>
            </div>
          </div>

          <div class="step-card">
            <div class="step-num">4</div>
            <div class="step-body">
              <div class="step-title">看板预览、生成与调班</div>
              <div class="step-desc">在「排班看板」一键生成当月排班，直接点击日历格子即可调班、顺延、导出 CSV 或同步飞书。</div>
              <button v-if="store.workspacePath" class="btn btn-sm btn-link" type="button" @click="navigateTo('preview')">
                前往排班看板 →
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <Sparkles :size="18" style="color: #3b82f6;" />
          <span>核心特性一览</span>
        </h2>
        <div class="features-list">
          <div class="feature-item">
            <div class="feature-icon">
              <Repeat :size="20" style="color: #2563eb;" />
            </div>
            <div>
              <strong>跨月无缝轮转</strong>
              <div class="feature-detail">系统会自动记忆上个月最后值班的人员位置（轮转游标），下个月排班自动紧接着排，无需人工记忆。</div>
            </div>
          </div>
          <div class="feature-item">
            <div class="feature-icon">
              <Calendar :size="20" style="color: #ea580c;" />
            </div>
            <div>
              <strong>中国法定节假日与调休感知</strong>
              <div class="feature-detail">自动识别法定节假日（如国庆、春节）与周末调休补班工作日，规则按实际工作日/节假日精准匹配。</div>
            </div>
          </div>
          <div class="feature-item">
            <div class="feature-icon">
              <Target :size="20" style="color: #059669;" />
            </div>
            <div>
              <strong>可视化灵活调班与顺延</strong>
              <div class="feature-detail">支持「轮空顺延（后面所有人自动前移）」与「全量撤销 (Undo)」。</div>
            </div>
          </div>
          <div class="feature-item">
            <div class="feature-icon">
              <Lock :size="20" style="color: #7c3aed;" />
            </div>
            <div>
              <strong>已排班锁定与归档保护</strong>
              <div class="feature-detail">已发布的历史月份可一键归档封存，防止误修改；后续月份调整时会自动保护已归档月份不受影响。</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 2. 排班状态说明 -->
    <div v-if="activeTab === 'status'" class="guide-content">
      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <BarChart3 :size="18" style="color: #3b82f6;" />
          <span>3 种排班状态全解析</span>
        </h2>
        <p>系统为每个月份的排班严格维护了以下三种状态，帮助您区分草稿预览、正式执行与历史封存：</p>

        <div class="status-table-wrapper">
          <table class="table status-table">
            <thead>
              <tr>
                <th style="width: 140px;">状态</th>
                <th style="width: 160px;">界面标识</th>
                <th>产生条件</th>
                <th>特性与权限</th>
                <th style="width: 140px;">常见操作</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <strong>草稿预览</strong><br>
                  <code style="font-size: 11px;">draft</code>
                </td>
                <td>
                  <span class="badge" style="background: #e0e7ff; color: #3730a3; display: inline-flex; align-items: center; gap: 4px;">
                    <Sparkles :size="12" />
                    <span>动态预览 (草稿)</span>
                  </span>
                </td>
                <td>未执行排班生成（<code>exports/</code> 下尚无该月文件）</td>
                <td>
                  • 根据规则和当前轮转游标<strong>动态推算</strong>。<br>
                  • 修改规则、人员或日历时会实时变化。<br>
                  • <strong>不可</strong>直接在单元格点击调班。
                </td>
                <td>点击「生成排班并保存」</td>
              </tr>
              <tr>
                <td>
                  <strong>已排班 / 固化</strong><br>
                  <code style="font-size: 11px;">scheduled</code>
                </td>
                <td>
                  <span class="badge" style="background: #dcfce7; color: #15803d; display: inline-flex; align-items: center; gap: 4px;">
                    <CheckCircle2 :size="12" />
                    <span>已排班</span>
                  </span>
                </td>
                <td>已生成排班文件（<code>exports/schedule-YYYY-MM.csv</code>），且未封存</td>
                <td>
                  • 排班已正式固化落盘。<br>
                  • <strong>支持在日历中点击调班</strong>（换人/顺延/代班）。<br>
                  • 支持「撤销 (Undo)」历史修改。<br>
                  • 轮转游标已记录，作为后续月份的排班基准。
                </td>
                <td>调班、导出 CSV、同步飞书、点击「归档」</td>
              </tr>
              <tr>
                <td>
                  <strong>已归档封存</strong><br>
                  <code style="font-size: 11px;">archived</code>
                </td>
                <td>
                  <span class="badge" style="background: #f1f5f9; color: #475569; display: inline-flex; align-items: center; gap: 4px;">
                    <Lock :size="12" />
                    <span>历史已归档</span>
                  </span>
                </td>
                <td>已生成排班，并在项目中标记为归档</td>
                <td>
                  • <strong>完全只读保护</strong>，禁止调班与撤销，防误操作。<br>
                  • 当重新生成前置月份或级联顺延调整时，<strong>受保护并自动跳过</strong>。
                </td>
                <td>查看、导出、点击「解除归档」</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="notice-box" style="margin-top: 16px;">
          <div style="display: flex; align-items: center; gap: 6px; font-weight: 600; margin-bottom: 4px;">
            <Lightbulb :size="14" style="color: #ca8a04;" />
            <span>最佳实践建议：</span>
          </div>
          每月初在看板中点击「生成排班」固化为 <code>已排班</code> 状态；当月度值班执行完毕、或排班正式公布后，点击看板右上角的 <code>归档</code> 进行封存，确保历史数据永远不会被后续排班计算覆盖。
        </div>
      </div>
    </div>

    <!-- 3. 核心轮转原理 -->
    <div v-if="activeTab === 'mechanisms'" class="guide-content">
      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <Cog :size="18" style="color: #3b82f6;" />
          <span>人员轮转与游标（State）机制</span>
        </h2>
        <p>很多排班系统每月都需要人工重新指定从谁开始，而 Easy Schedule 通过<strong>轮转游标（State Cursor）</strong>实现了全自动化公平轮转：</p>

        <div class="concept-box">
          <div class="concept-title">1. 分组内的顺序即轮转次序</div>
          <p>在「分组」页中，例如运维组有 <code>[张三, 李四, 王五, 赵六]</code> 4 位成员：</p>
          <ul>
            <li>第 1 个值班日派给：<strong>张三</strong></li>
            <li>第 2 个值班日派给：<strong>李四</strong></li>
            <li>第 3 个值班日派给：<strong>王五</strong></li>
            <li>第 4 个值班日派给：<strong>赵六</strong></li>
            <li>第 5 个值班日重新回到：<strong>张三</strong>（周而复始循环）</li>
          </ul>
        </div>

        <div class="concept-box">
          <div class="concept-title">2. 跨月接续原理（State Cursor）</div>
          <p>
            当 8 月排班结束时，如果最后一个值班人是 <strong>李四</strong>，系统会自动在本地记录当前游标指向李四。<br>
            当您排 9 月时，系统会自动从 <strong>王五</strong> 开始排，绝不会发生“每个月 1 号总是从张三重新开始”的不公平现象！
          </p>
        </div>

        <div class="concept-box">
          <div class="concept-title">3. 多规则独立轮转</div>
          <p>
            如果系统内配置了多个排班规则（例如：<code>工作日白班</code> 与 <code>周末值班</code> 分别由不同分组或同一分组负责），每个规则各自拥有独立的轮转游标，互不干扰、独立推进。
          </p>
        </div>
      </div>
    </div>

    <!-- 4. 调班与顺延 -->
    <div v-if="activeTab === 'adjust'" class="guide-content">
      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <RefreshCw :size="18" style="color: #3b82f6;" />
          <span>轮空顺延与智能调班</span>
        </h2>
        <p>在实际值班中，常遇到请假、出差、临时调休等情况。在「排班看板」中，只需<strong>点击对应的排班人员单元格</strong>，即可呼出轮空弹窗：</p>

        <div class="feature-grid-3">
          <div class="feature-card-sub">
            <div class="badge" style="background: #fef3c7; color: #92400e; margin-bottom: 8px;">轮空顺延：后续人员自动前移</div>
            <p><strong>场景：</strong>张三今天突发有事无法值班，将其当天轮空，由后续人员顶上，且<strong>后续所有人依次往后顺延</strong>。</p>
            <p class="hint">确认后系统会自动重新推算当月及后续未归档月份的所有排班，其他规则的轮流顺序不受影响。</p>
          </div>

          <div class="feature-card-sub">
            <div class="badge" style="background: #dbeafe; color: #1e40af; margin-bottom: 8px;">安全保障：历史撤销 (Undo)</div>
            <p><strong>场景：</strong>轮空错了或者需要撤回到修改前的状态。</p>
            <p class="hint">看板右上角随时提供「撤销修改」按钮，支持多步精准回退。</p>
          </div>
        </div>
      </div>
    </div>

    <!-- 5. 节假日与日历 -->
    <div v-if="activeTab === 'calendar'" class="guide-content">
      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <Calendar :size="18" style="color: #3b82f6;" />
          <span>节假日与特殊日期日历</span>
        </h2>
        <p>排班系统内置了完善的日期类型判定体系：</p>

        <div class="features-list">
          <div class="feature-item">
            <div class="feature-icon">
              <Building2 :size="20" style="color: #2563eb;" />
            </div>
            <div>
              <strong>常规工作日 (workday) 与 周末 (rest_day)</strong>
              <div class="feature-detail">周一至周五默认为工作日，周六周日默认为休息日。</div>
            </div>
          </div>
          <div class="feature-item">
            <div class="feature-icon">
              <Sparkles :size="20" style="color: #dc2626;" />
            </div>
            <div>
              <strong>法定节假日 (holiday)</strong>
              <div class="feature-detail">如元旦、春节、清明、五一、端午、中秋、国庆等放假日期。新建项目时可一键拉取中国官方放假安排。</div>
            </div>
          </div>
          <div class="feature-item">
            <div class="feature-icon">
              <Briefcase :size="20" style="color: #d97706;" />
            </div>
            <div>
              <strong>调休补班工作日 (workday)</strong>
              <div class="feature-detail">因节假日调休而在周六/周日需要上班的日期，系统会自动标记为工作日，精准套用工作日排班规则。</div>
            </div>
          </div>
          <div class="feature-item">
            <div class="feature-icon">
              <Edit3 :size="20" style="color: #059669;" />
            </div>
            <div>
              <strong>可视化点击修改</strong>
              <div class="feature-detail">在「节假日日历」页面中，点击任意日期即可直接手动切换其类型（工作日/休息日/节假日），并可打上自定义标签。</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 6. 飞书集成 -->
    <div v-if="activeTab === 'feishu'" class="guide-content">
      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <Send :size="18" style="color: #3b82f6;" />
          <span>飞书日历与多维表格（Bitable）集成</span>
        </h2>
        <p>Easy Schedule 深度集成了飞书生态，可在「设置」页开启飞书集成功能：</p>

        <div class="concept-box">
          <div class="concept-title">1. 飞书日历全天日程同步</div>
          <p>
            排班生成后，支持一键将值班日程直接推送到值班人员的飞书个人日历中，值班员工当天在飞书即可收到日程提醒。
          </p>
        </div>

        <div class="concept-box">
          <div class="concept-title">2. 飞书多维表格（Bitable）排班明细同步与归档</div>
          <p>
            支持将生成的排班结果一键同步到指定的飞书多维表格（Bitable）中，方便团队在飞书内进行查看、统计工时与手机端共享。
          </p>
        </div>

        <div class="concept-box">
          <div class="concept-title">3. 飞书成员姓名智能匹配</div>
          <p>
            支持输入飞书开放平台凭证（App ID / App Secret），自动拉取租户通讯录，将本地人员姓名与飞书用户 Open ID 精准匹配绑定。
          </p>
        </div>
      </div>
    </div>

    <!-- 7. 备份与交接 -->
    <div v-if="activeTab === 'backup'" class="guide-content">
      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <Package :size="18" style="color: #3b82f6;" />
          <span>项目备份、恢复与跨机器交接</span>
        </h2>
        <p>排班项目的交接与跨设备迁移非常简单可靠：</p>

        <div class="feature-grid-3">
          <div class="feature-card-sub">
            <div class="badge" style="background: #e0e7ff; color: #3730a3; margin-bottom: 8px;">1. 一键全量备份</div>
            <p>在「设置」页底部，点击「导出项目完整备份」，系统会将所有人员、分组、规则、日历、轮转游标及历史排班表打包为一个 <code>.json</code> 或 <code>.easyschedule</code> 备份文件。</p>
          </div>

          <div class="feature-card-sub">
            <div class="badge" style="background: #dcfce7; color: #15803d; margin-bottom: 8px;">2. 一键导入恢复</div>
            <p>在启动页点击「从备份导入并创建」，选择备份文件即可在几秒钟内完整恢复整个排班工作区，继续历史轮转次序。</p>
          </div>

          <div class="feature-card-sub">
            <div class="badge" style="background: #f1f5f9; color: #475569; margin-bottom: 8px;">3. 绿色透明的本地文件</div>
            <p>所有数据均以纯文本 <code>YAML</code> 和 <code>JSON</code> 存放在项目本地文件夹中，支持用 VSCode / 文本编辑器直接查看，也方便放入 Git 进行版本管理。</p>
          </div>
        </div>
      </div>
    </div>

    <!-- 8. 常见问题 FAQ -->
    <div v-if="activeTab === 'faq'" class="guide-content">
      <div class="card">
        <h2 class="card-title" style="display: flex; align-items: center; gap: 6px;">
          <HelpCircle :size="18" style="color: #3b82f6;" />
          <span>常见问题与解答 (FAQ)</span>
        </h2>

        <div class="faq-list">
          <div class="faq-item">
            <div class="faq-q">Q: 我在一个月内调了班，下个月排班会自动接续吗？会不会打乱轮转？</div>
            <div class="faq-a">
              A: 如果您选择的是「直接换人」，属于临时顶替，不会影响轮转游标，下个月依然按原定节奏推进；如果您选择的是「顺延后续排班」，系统会自动重新更新游标，下个月将顺畅接着顺延后的最新人员开始排。
            </div>
          </div>

          <div class="faq-item">
            <div class="faq-q">Q: 为什么在看板中点击某些人员无法调班？</div>
            <div class="faq-a">
              A: 请检查当前月份是否为「草稿预览（未保存）」或「已归档锁定（已封存）」状态。只有先点击「生成排班并保存」变为 <code>已排班</code> 状态后才能调班；如果是已归档月份，需点击「解除归档」后方可修改。
            </div>
          </div>

          <div class="faq-item">
            <div class="faq-q">Q: 同一个人在同一天能排两个班次吗？</div>
            <div class="faq-a">
              A: 系统默认支持同天存在多个不同班次/规则。如果人员充足且希望完全避免同一人同天重复值班，可以在调班时人工校验或在规则中指定不同分组。
            </div>
          </div>

          <div class="faq-item">
            <div class="faq-q">Q: 如何将排班表分享给不使用此软件的同事？</div>
            <div class="faq-a">
              A: 排班生成后会自动在项目的 <code>exports/</code> 目录下生成标准 <code>CSV</code> 文件，可以用 Excel 随时打开或打印；也可以开启飞书集成，一键同步到飞书多维表格或直接推送日历日程。
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.guide-container {
  max-width: 1080px;
  margin: 0 auto;
}

.guide-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 12px;
}

.guide-tab-btn {
  padding: 8px 14px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}

.guide-tab-btn:hover {
  background: #f8fafc;
  color: var(--text);
  border-color: #cbd5e1;
}

.guide-tab-btn.active {
  background: #eff6ff;
  border-color: #3b82f6;
  color: #1d4ed8;
  font-weight: 600;
}

.guide-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.intro-card {
  border-left: 4px solid var(--primary);
}

.steps-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 14px;
  margin-top: 16px;
}

.step-card {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 14px;
  display: flex;
  gap: 12px;
}

.step-num {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--primary);
  color: #ffffff;
  font-weight: 700;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.step-body {
  flex: 1;
}

.step-title {
  font-weight: 600;
  color: #1e293b;
  margin-bottom: 4px;
}

.step-desc {
  font-size: 12px;
  color: #64748b;
  line-height: 1.5;
  margin-bottom: 8px;
}

.features-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 8px;
}

.feature-item {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 10px 12px;
  border-radius: 6px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.feature-icon {
  font-size: 20px;
  line-height: 1;
}

.feature-detail {
  font-size: 12px;
  color: #64748b;
  margin-top: 2px;
}

.status-table-wrapper {
  overflow-x: auto;
  margin-top: 12px;
}

.status-table th {
  background: #f8fafc;
  white-space: nowrap;
}

.status-table td {
  vertical-align: top;
  line-height: 1.6;
}

.concept-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 12px 16px;
  margin-top: 12px;
}

.concept-title {
  font-weight: 600;
  color: #1e293b;
  margin-bottom: 6px;
}

.concept-box p {
  margin: 0 0 6px 0;
  font-size: 13px;
  color: #334155;
}

.concept-box ul {
  margin: 0;
  padding-left: 20px;
  font-size: 13px;
  color: #475569;
}

.feature-grid-3 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
  margin-top: 12px;
}

.feature-card-sub {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 14px;
}

.feature-card-sub p {
  margin: 0 0 6px 0;
  font-size: 13px;
  color: #334155;
}

.faq-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 12px;
}

.faq-item {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 12px 16px;
}

.faq-q {
  font-weight: 600;
  color: #0f172a;
  margin-bottom: 6px;
  font-size: 14px;
}

.faq-a {
  font-size: 13px;
  color: #475569;
  line-height: 1.6;
}
</style>
