import axios from '@/lib/axios';
import GithubSlugger from 'github-slugger';

import type { FlowFragmentFragment, TaskFragmentFragment } from '@/graphql/types';

import { StatusType } from '@/graphql/types';
import { Log } from '@/lib/log';

const getStatusEmoji = (status: StatusType): string => {
    switch (status) {
        case StatusType.Created: {
            return '📝';
        }

        case StatusType.Failed: {
            return '❌';
        }

        case StatusType.Finished: {
            return '✅';
        }

        case StatusType.Running: {
            return '⚡';
        }

        case StatusType.Waiting: {
            return '⏳';
        }

        default: {
            return '📝';
        }
    }
};

const shiftMarkdownHeaders = (text: string, shiftBy: number): string => {
    return text.replaceAll(/^(#{1,6})\s+(.+)$/gm, (match, hashes, content) => {
        const currentLevel = hashes.length;
        const newLevel = Math.min(currentLevel + shiftBy, 6);
        const newHashes = '#'.repeat(newLevel);

        return `${newHashes} ${content}`;
    });
};

const createAnchor = (text: string): string => {
    const slugger = new GithubSlugger();

    return slugger.slug(text);
};

const generateTableOfContents = (tasks: TaskFragmentFragment[], flow?: FlowFragmentFragment | null): string => {
    let toc = '';

    if (flow) {
        const flowEmoji = getStatusEmoji(flow.status);
        toc = `# ${flowEmoji} ${flow.id}. ${flow.title}\n\n`;
    }

    if (!tasks || tasks.length === 0) {
        return toc;
    }

    const sortedTasks = [...tasks].sort((a, b) => +a.id - +b.id);

    sortedTasks.forEach((task) => {
        const taskEmoji = getStatusEmoji(task.status);
        const taskTitle = `${taskEmoji} ${task.id}. ${task.title}`;
        // Anchor must be generated from the exact heading text (emoji included) — rehype-slug
        // computes the same slug from the rendered <h3>, so any mismatch breaks the link.
        const taskAnchor = createAnchor(`${taskEmoji} ${task.id}. ${task.title}`);

        toc += `- [${taskTitle}](#${taskAnchor})\n`;

        if (task.subtasks && task.subtasks.length > 0) {
            const sortedSubtasks = [...task.subtasks].sort((a, b) => +a.id - +b.id);

            sortedSubtasks.forEach((subtask) => {
                const subtaskEmoji = getStatusEmoji(subtask.status);
                const subtaskTitle = `${subtaskEmoji} ${subtask.id}. ${subtask.title}`;
                const subtaskAnchor = createAnchor(`${subtaskEmoji} ${subtask.id}. ${subtask.title}`);
                toc += `  - [${subtaskTitle}](#${subtaskAnchor})\n`;
            });
        }
    });

    return `${toc}\n---\n\n`;
};

export const generateReport = (tasks: TaskFragmentFragment[], flow?: FlowFragmentFragment | null): string => {
    if (!tasks || tasks.length === 0) {
        if (flow) {
            const flowEmoji = getStatusEmoji(flow.status);

            return `# ${flowEmoji} ${flow.id}. ${flow.title}\n\nNo tasks available for this flow.`;
        }

        return 'No tasks available for this flow.';
    }

    const sortedTasks = [...tasks].sort((a, b) => +a.id - +b.id);

    let report = generateTableOfContents(tasks, flow);

    sortedTasks.forEach((task, taskIndex) => {
        const taskEmoji = getStatusEmoji(task.status);
        report += `### ${taskEmoji} ${task.id}. ${task.title}\n\n`;

        // Shift the task's own input headings down by 3 so they slot below the H3 task title
        // (H1→H4, H2→H5, etc.) — keeps the report's outline consistent across sections.
        if (task.input?.trim()) {
            const shiftedInput = shiftMarkdownHeaders(task.input, 3);
            report += `${shiftedInput}\n\n`;
        }

        if (task.result?.trim()) {
            report += `---\n\n${task.result}\n\n`;
        }

        if (task.subtasks && task.subtasks.length > 0) {
            const sortedSubtasks = [...task.subtasks].sort((a, b) => +a.id - +b.id);

            sortedSubtasks.forEach((subtask) => {
                const subtaskEmoji = getStatusEmoji(subtask.status);
                report += `#### ${subtaskEmoji} ${subtask.id}. ${subtask.title}\n\n`;

                if (subtask.description?.trim()) {
                    report += `${subtask.description}\n\n`;
                }

                if (subtask.result?.trim()) {
                    report += `---\n\n${subtask.result}\n\n`;
                }
            });
        }

        if (taskIndex < sortedTasks.length - 1) {
            report += '---\n\n';
        }
    });

    return report.trim();
};

export const generateFileName = (flow: FlowFragmentFragment): string => {
    const flowId = flow.id;
    const flowTitle = flow.title
        .replaceAll(/[^\w\s.-]/g, '_')
        .replaceAll(/[\s\u2000-\u200B]+/g, '_')
        .toLowerCase()
        .slice(0, 150)
        .replace(/_+$/, '');

    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');

    const datetime = `${year}${month}${day}${hours}${minutes}${seconds}`;

    return `report_flow_${flowId}_${flowTitle}_${datetime}`;
};

export const downloadTextFile = (content: string, fileName: string, mimeType = 'text/plain'): void => {
    try {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.style.display = 'none';

        document.body.append(link);
        link.click();
        link.remove();

        URL.revokeObjectURL(url);
    } catch (error) {
        Log.error('Failed to download file:', error);
        throw error;
    }
};

export const copyToClipboard = async (text: string): Promise<boolean> => {
    try {
        await navigator.clipboard.writeText(text);

        return true;
    } catch (error) {
        Log.error('Failed to copy to clipboard:', error);

        return false;
    }
};

// Lazy-load the PDF generator so @react-pdf/renderer (~1.5 MB) is fetched
// only when the user actually triggers a PDF export, not on every page that
// imports report utilities (flow.tsx, flow-report.tsx).
export const generatePDFFromMarkdown = async (content: string, fileName: string): Promise<void> => {
    const { generatePDFFromMarkdownNew } = await import('./report-pdf');

    return generatePDFFromMarkdownNew(content, fileName);
};

export const generatePDFBlob = async (content: string): Promise<Blob> => {
    const { generatePDFBlobNew } = await import('./report-pdf');

    return generatePDFBlobNew(content);
};

/** Expand only explicitly referenced evidence files; never invent missing evidence. */
export const generateReportWithEvidence = async (
    tasks: TaskFragmentFragment[],
    flow: FlowFragmentFragment,
): Promise<string> => {
    const redact = (text: string): string =>
        text
            .replace(/((?:authorization|cookie|set-cookie|x-api-key)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
            .replace(
                /((?:密码|password|access_token|refresh_token|api_key|secret)\s*[：:=]\s*)[^\s,，;；]+/gi,
                '$1[REDACTED]',
            )
            .replace(/([\w.+-]+@[\w.-]+\.[a-z]{2,}\s*\n)[^\s\n]+/gi, '$1[REDACTED]');
    let report = redact(generateReport(tasks, flow));
    try {
        const [{ client }, { TerminalLogsDocument }] = await Promise.all([
            import('@/lib/apollo'),
            import('@/graphql/types'),
        ]);
        const { data } = await client.query({
            query: TerminalLogsDocument,
            variables: { flowId: flow.id },
            fetchPolicy: 'network-only',
        });
        report +=
            '\n\n# 实际执行记录\n\n以下为系统保存的终端输入与输出。命令存在不等于请求成功；需结合输出中的请求、响应和业务结果判断。\n';
        for (const log of data?.terminalLogs || []) {
            const text = redact(log.text);
            const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) || []).map((value) => value.length + 1)));
            report += `\n## 记录 ${log.id} · ${log.type} · 任务 ${log.taskId ?? '-'} / 子任务 ${log.subtaskId ?? '-'}\n\n${fence}text\n${text}\n${fence}\n`;
        }
    } catch {
        report += '\n\n实际执行记录读取失败，本次导出缺少终端证据。\n';
    }
    try {
        const [{ client }, { MessageLogsDocument, MessageLogType }] = await Promise.all([
            import('@/lib/apollo'),
            import('@/graphql/types'),
        ]);
        const { data } = await client.query({
            query: MessageLogsDocument,
            variables: { flowId: flow.id },
            fetchPolicy: 'network-only',
        });
        report +=
            '\n\n# 按测试项的验证过程与请求响应（对话记录）\n\n保留对话中已有的验证说明、基线、异常请求和响应。对话描述不自动等同于原始抓包；示例或未验证内容仍按原标注，需与执行记录及证据文件交叉核验。\n';
        for (const log of data?.messageLogs || []) {
            if (![MessageLogType.Answer, MessageLogType.Report, MessageLogType.Done].includes(log.type)) continue;
            const parts = [...new Set([log.message, log.result].filter((text) => text?.trim()))];
            if (!parts.length) continue;
            report += `\n## 来源消息 ${log.id} · 任务 ${log.taskId ?? '-'} / 子任务 ${log.subtaskId ?? '-'}\n\n${parts.map((text) => shiftMarkdownHeaders(redact(text), 2)).join('\n\n')}\n`;
        }
    } catch {
        report += '\n\n逐项验证对话读取失败，本次导出不包含完整对话证据。\n';
    }
    const paths = [...new Set(report.match(/\/work\/[a-zA-Z0-9_./-]+\.(?:md|json|txt|csv|log|har)\b/g) || [])];
    if (!paths.length) return report;
    report += '\n\n# 测试过程与证据附件\n\n以下为实际读取的证据文件；文件中的结论仍需结合请求、响应及业务结果核验。\n';
    for (const path of paths) {
        if (path.split('/').includes('..')) continue;
        const query = new URLSearchParams({ path: `container/${path.slice(1)}` });
        let content: unknown;
        try {
            try {
                content = await axios.get<unknown, unknown>(`/flows/${flow.id}/files/download?${query}`, {
                    responseType: 'text',
                    transformResponse: [(value: unknown) => value],
                });
            } catch {
                await axios.post(`/flows/${flow.id}/files/pull`, { paths: [path] });
                content = await axios.get<unknown, unknown>(`/flows/${flow.id}/files/download?${query}`, {
                    responseType: 'text',
                    transformResponse: [(value: unknown) => value],
                });
            }
            if (typeof content !== 'string') throw new Error('Unexpected evidence format');
            // Strip common credentials from exported evidence.
            content = redact(content)
                .replace(/((?:authorization|cookie|set-cookie|x-api-key)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
                .replace(/("(?:password|access_token|refresh_token|api_key|secret)"\s*:\s*")[^"]*/gi, '$1[REDACTED]');
            const fence = '`'.repeat(Math.max(3, ...(content.match(/`+/g) || []).map((value) => value.length + 1)));
            report += path.endsWith('.md')
                ? `\n## ${path}\n\n${shiftMarkdownHeaders(content, 2)}\n`
                : `\n## ${path}\n\n${fence}text\n${content}\n${fence}\n`;
        } catch {
            report += `\n## ${path}\n\n证据文件未能读取：可能不存在、容器已停止或当前账号无权限。本项不构成已验证证据。\n`;
        }
    }
    return report;
};
