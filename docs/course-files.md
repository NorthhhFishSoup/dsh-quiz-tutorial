# 课程文件与本地讲义

课程保存在 `<DSH_HOME>/dsh-teacher/courses/<id>.json`。教师面板和 Quiz 共用已有题集，
课程归属仅在内存中计算。创建课程不会搬动题集或修改浏览器的作答记录。

## 创建课程

使用面板新建课程，或者向受保护的 `POST /dsh-teacher/courses/create` 提交 JSON。

```json
{
  "id": "os",
  "title": "操作系统",
  "description": "进程、内存与文件系统",
  "subjectAliases": ["OS", "Operating Systems"]
}
```

- 只接受这四个字段。`id` 和 `title` 必填。课程和材料 ID 均须匹配
  `^[a-z0-9][a-z0-9_-]{0,63}$`，并排除 Windows 保留设备名。
- 标题和每个别名为非空单行文本，最多 120 字符。别名最多 50 个，重复值自动合并。
  说明最多 600 字符。长度按 JavaScript 字符串的 UTF-16 代码单元计算。
- Host 先写同目录的独占临时文件，关闭后用硬链接一次性发布到目标名称，随后移除临时名称。
  目标已存在时新建失败，原文件不变。课程目录所在文件系统须支持硬链接。
- 新课程的材料授权列表为空。要修改已有课程，请手动编辑本地 JSON，保留
  `formatVersion: 1` 与匹配文件名的 `id`。课程文件上限 128 KiB，编码为 UTF-8。
  可手动设置数值 `order`，课程按升序显示，缺省为 0。

## 题集如何归类

1. 题集有显式 `courseId` 时，以此为准。若课程已删除或不存在，题集进入未归类并提示异常。
2. 省略 `courseId` 时，Host 用去掉两端空白的 `subject` 精确匹配所有课程标题和别名，区分大小写。
3. 多门课程命中同一名称时，题集进入未归类，诊断列出冲突课程 ID。未命中时也进入未归类。

## 手动授权材料

只有本地课程文件可以授权目录和材料。请逐项核对需要开放的目录和文件，避免把整个主目录
设为授权根。以下示例适用于 Windows，其他平台请改为本机绝对路径。

```json
{
  "formatVersion": 1,
  "id": "os",
  "title": "操作系统",
  "subjectAliases": ["OS", "Operating Systems"],
  "materialRoots": ["D:\\Notes\\OS"],
  "materials": [
    {
      "id": "memory",
      "label": "虚拟内存",
      "kind": "markdown",
      "path": "D:\\Notes\\OS\\memory.md"
    }
  ]
}
```

材料 `id` 在课程内唯一，`label` 遵循标题限制。`kind` 可省略，支持 `markdown` 和 `text`。
可在材料对象上添加 `sha256`，值为原始文件全部字节的 64 位十六进制 SHA-256 摘要。
在 PowerShell 中可用下列命令核对。

```powershell
(Get-FileHash -LiteralPath 'D:\Notes\OS\memory.md' -Algorithm SHA256).Hash
```

课程目录与课程文件本身不得是符号链接。读取材料前，Host 将配置中的授权根和文件解析到
真实路径，按目录边界检查，打开后再次验证路径、文件身份和大小。材料须为普通 UTF-8 文本文件，
不含 NUL，最多 2 MiB。失效或越界材料会从清单中排除并报告，课程和其他材料仍可用。
请保护课程文件和授权根的本机写权限，避免其他用户替换授权配置。

## 按行引用

`GET /dsh-teacher/courses` 返回的课程材料清单只含 `id`、`label`、`lineCount`。
引用时向 `POST /dsh-teacher/notes/citation` 提交以下格式的 JSON，禁止传入路径。

```json
{ "courseId": "os", "materialId": "memory", "startLine": 1, "endLine": 3 }
```

行号从 1 开始，包含首尾两行。一次最多 200 行，返回文本最多 64 KiB。
文本去掉 UTF-8 BOM，将 CRLF 和 CR 统一成 LF，末尾换行不额外计一行。
文件消失、行号越界、材料 ID 不唯一或超出授权时请求失败。

响应含 `text`、`startLine`、`endLine`、`totalLines`、当前 `sha256` 和 `stale`。
缺少基准摘要或内容改变时，`stale` 为 `true`，仍返回当前行。请先核对原文与行号，再手动
更新课程文件中的摘要。切换行尾格式或 BOM 也会改变摘要。读取不会回写课程或讲义。
