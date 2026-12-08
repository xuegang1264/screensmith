<script setup>
import ScreenCanvas from '../components/screen/ScreenCanvas.vue'
import EditorLayout from '../components/editor/EditorLayout.vue'
import { useProjectStore } from '../stores/projectStore'

const projectStore = useProjectStore()
</script>

<template>
  <EditorLayout v-slot="{ preview, previewSize, previewFit }">
    <ScreenCanvas
      :key="projectStore.activePage.id"
      :page-name="projectStore.activePage.name"
      :layout-editable="!preview"
      :preview-size="previewSize"
      :preview-fit="previewFit"
    />
  </EditorLayout>
</template>
