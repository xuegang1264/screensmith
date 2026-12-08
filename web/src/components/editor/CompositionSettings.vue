<script setup>
import { computed } from 'vue'
import { ElMessage } from 'element-plus'
import { useGridStore } from '../../stores/gridStore.js'
const props = defineProps({ group: { type: Object, required: true } })
const grid = useGridStore()
const descriptor = computed(() => props.group.composition)
const settings = computed(() => descriptor.value?.settings || {})
const layout = computed(() => descriptor.value?.layout || props.group.autoLayout || { mode: 'free', direction: 'column', gap: 6, padding: 6, align: 'stretch' })
const labels = { 'user-info': '组合用户信息', 'progress-gauge': '组合进度条', 'ranking-list': '重复排行榜', tabs: '标签内容容器', carousel: '轮播内容容器' }
function apply(key, value) {
  if (!grid.updateCompositionSettings(props.group.id, { [key]: value })) ElMessage.warning('数据无效或组件超出画布，请检查字段、位置及成员是否完整')
}
function flow(key, value) {
  if (!grid.updateCompositionLayout(props.group.id, { [key]: value })) ElMessage.warning('无法排列：请检查容器空间、成员完整性及旋转角度')
}
function editItem(key, index, field, value) {
  apply(key, settings.value[key].map((item, i) => i === index ? { ...item, [field]: value } : { ...item }))
}
function addItem(key) {
  const id = `item-${globalThis.crypto?.randomUUID?.() || Date.now()}`
  apply(key, [...settings.value[key], key === 'items' ? { id, label: '新项目', value: 0 } : { id, label: '新内容', content: '内容说明', image: '' }])
}
function removeItem(key, index) { apply(key, settings.value[key].filter((_, i) => i !== index)) }
function moveItem(key, index, offset) {
  const next = settings.value[key].map(item => ({ ...item })), other = index + offset
  if (other < 0 || other >= next.length) return
  ;[next[index], next[other]] = [next[other], next[index]]
  apply(key, next)
}
</script>
<template>
  <section class="composition-settings" aria-label="组合组件配置">
    <h3>{{ labels[descriptor?.type] || '组合自动布局' }}</h3>
    <p>双击进入内部独立设置样式。数据字段会同步对应成员；自由布局保留手动位置。</p>
    <button v-if="descriptor?.type === 'ranking-list' && descriptor.version === 1" type="button" @click="grid.upgradeRankingProgress(group.id) || ElMessage.warning('升级失败，请检查成员样式和画布范围')">升级为基础进度条</button>
    <template v-if="descriptor">
      <label>标题<input :value="settings.title" @change="apply('title', $event.target.value)"></label>
      <template v-if="descriptor.type === 'user-info'">
        <label>用户名<input :value="settings.username" @change="apply('username', $event.target.value)"></label>
        <label>头像地址<input :value="settings.avatarSource" @change="apply('avatarSource', $event.target.value)"></label>
        <label>头像形状<select :value="settings.avatarShape" @change="apply('avatarShape', $event.target.value)"><option value="circle">圆形</option><option value="rounded">圆角</option><option value="square">方形</option></select></label>
      </template>
      <template v-if="descriptor.type === 'progress-gauge'">
        <label>当前进度<input type="number" min="0" :value="settings.value" @change="apply('value', Number($event.target.value))"></label>
        <label>目标总量<input type="number" min="0.000001" :value="settings.total" @change="apply('total', Number($event.target.value))"></label>
        <p>百分比和填充宽度根据当前进度／目标总量自动计算。</p>
      </template>
      <label v-if="['progress-gauge', 'ranking-list'].includes(descriptor.type)">单位<input :value="settings.unit" @change="apply('unit', $event.target.value)"></label>
      <label v-if="descriptor.type === 'ranking-list'">显示前几名<input type="number" min="1" max="50" :value="settings.visibleCount" @change="apply('visibleCount', Number($event.target.value))"></label>
      <template v-for="key in ['items', 'pages']" :key="key">
        <template v-if="settings[key]">
          <div v-for="(item, index) in settings[key]" :key="item.id" class="repeat-item">
            <label>{{ key === 'items' ? '名称' : '标签／标题' }}<input :value="item.label" @change="editItem(key, index, 'label', $event.target.value)"></label>
            <label v-if="key === 'items'">数值<input type="number" min="0" :value="item.value" @change="editItem(key, index, 'value', Number($event.target.value))"></label>
            <template v-else>
              <label>说明<textarea :value="item.content" @change="editItem(key, index, 'content', $event.target.value)" /></label>
              <label>图片地址<input :value="item.image" @change="editItem(key, index, 'image', $event.target.value)"></label>
              <button type="button" :aria-pressed="settings.activeId === item.id" @click="apply('activeId', item.id)">{{ settings.activeId === item.id ? '正在编辑此内容' : '编辑此内容' }}</button>
            </template>
            <div class="actions"><button type="button" :disabled="index === 0" @click="moveItem(key, index, -1)">上移</button><button type="button" :disabled="index === settings[key].length - 1" @click="moveItem(key, index, 1)">下移</button><button type="button" :disabled="key === 'pages' && settings.pages.length === 1" @click="removeItem(key, index)">删除</button></div>
          </div>
          <button type="button" :disabled="settings[key].length >= 50" @click="addItem(key)">{{ key === 'items' ? '添加数据行' : '添加内容分区' }}</button>
        </template>
      </template>
      <p v-if="settings.items">按数值自动降序，只显示设定的前几名，完整数据仍保留。新增行继承第一行对应元素的样式；手动排版后可切回自动布局重新排列。</p>
      <p v-if="settings.pages">选定分区后，添加的基础组件归属该分区；预览时点击导航切换。图片存在时替代默认文字，额外添加的成员仍显示。</p>
      <template v-if="descriptor.type === 'carousel'">
        <label>自动播放<input type="checkbox" :checked="settings.autoplay" @change="apply('autoplay', $event.target.checked)"></label>
        <label>播放间隔（ms）<input type="number" min="1000" max="3600000" :value="settings.interval" @change="apply('interval', Number($event.target.value))"></label>
        <label>循环<input type="checkbox" :checked="settings.loop" @change="apply('loop', $event.target.checked)"></label>
        <label>悬停暂停<input type="checkbox" :checked="settings.pauseOnHover" @change="apply('pauseOnHover', $event.target.checked)"></label>
      </template>
    </template>
    <label>布局方式<select :value="layout.mode" @change="flow('mode', $event.target.value)"><option value="free">自由布局</option><option value="auto">自动布局</option></select></label>
    <label v-if="!descriptor || ['user-info', 'ranking-list'].includes(descriptor.type)">排列方向<select :value="layout.direction" @change="flow('direction', $event.target.value)"><option value="row">横向</option><option value="column">纵向</option></select></label>
    <label>间距（px）<input type="number" min="0" max="100" :value="layout.gap" @change="flow('gap', Number($event.target.value))"></label>
    <label>内边距（px）<input type="number" min="0" max="100" :value="layout.padding" @change="flow('padding', Number($event.target.value))"></label>
    <label v-if="!descriptor">交叉轴对齐<select :value="layout.align" @change="flow('align', $event.target.value)"><option value="start">起点</option><option value="center">居中</option><option value="end">末尾</option><option value="stretch">拉伸</option></select></label>
    <button type="button" @click="flow('mode', 'auto')">按当前规则重新排列</button>
  </section>
</template>
<style scoped>
.composition-settings { margin-top: 16px; border-top: 1px solid var(--border); padding-top: 12px; }
h3 { font-size: 13px; } p { color: var(--text-muted); line-height: 1.6; font-size: 11px; }
label { display: flex; flex-direction: column; gap: 5px; margin: 10px 0; }
input, select, textarea, button { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; padding: 5px; min-width: 0; max-width: 100%; }
input[type=checkbox] { align-self: start; } button { cursor: pointer; } button[aria-pressed=true] { border-color: var(--accent); }
.repeat-item { padding: 8px; margin: 10px 0; border: 1px solid var(--border-light); border-radius: 4px; }
.actions { display: flex; gap: 5px; margin-top: 8px; } button:disabled { opacity: .4; }
</style>
