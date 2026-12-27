import { readFileSync } from 'node:fs'

export function activateTutorial({ registerSkill }) {
  registerSkill({
    name: 'dsh-teacher',
    description: '围绕一个课程目标逐步讲解、提问、给出候选评价并引导独立练习。',
    whenToUse: '学生请求交互教程，或从 DSH Teacher 工作台复制一条教学请求时使用。',
    source: 'custom',
    invocation: { modelInvocable: true, userInvocable: true },
    content: readFileSync(new URL('../../teacher-skill.md', import.meta.url), 'utf8'),
  })
}
