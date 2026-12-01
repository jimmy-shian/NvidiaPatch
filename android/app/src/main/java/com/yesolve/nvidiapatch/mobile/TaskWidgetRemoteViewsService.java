package com.yesolve.nvidiapatch.mobile;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.util.ArrayList;
import java.util.List;

public class TaskWidgetRemoteViewsService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new TaskWidgetViewsFactory(getApplicationContext());
    }

    static class TaskWidgetViewsFactory implements RemoteViewsFactory {
        private static final int MAX_CHUNK_LEN = 160;
        private final Context context;
        private final List<String> paragraphs = new ArrayList<>();
        private String activeConversationId = null;
        private String activeTaskId = null;

        TaskWidgetViewsFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
            loadData();
        }

        @Override
        public void onDataSetChanged() {
            loadData();
        }

        private void loadData() {
            paragraphs.clear();
            TaskWidgetProvider.WidgetTaskSnapshot snapshot = TaskWidgetProvider.resolveActiveTask(context);
            activeConversationId = snapshot.conversationId;
            activeTaskId = snapshot.taskId;

            String body = (snapshot.fullContent != null && !snapshot.fullContent.trim().isEmpty())
                    ? snapshot.fullContent.trim()
                    : (snapshot.summary != null && !snapshot.summary.trim().isEmpty()
                        ? snapshot.summary.trim()
                        : "點擊開啟 NvidiaPatch 設定排程分析。");

            String[] rawLines = body.split("\\r?\\n");
            for (String rawLine : rawLines) {
                String line = rawLine.trim();
                if (line.isEmpty()) continue;
                appendChunkedParagraph(line);
            }

            if (paragraphs.isEmpty()) {
                paragraphs.add(body);
            }
        }

        private void appendChunkedParagraph(String line) {
            int start = 0;
            int len = line.length();
            while (start < len) {
                if (len - start <= MAX_CHUNK_LEN) {
                    paragraphs.add(line.substring(start).trim());
                    break;
                }
                int end = Math.min(len, start + MAX_CHUNK_LEN);
                int cut = -1;
                int minCut = start + (MAX_CHUNK_LEN / 2);
                for (int i = end - 1; i >= minCut; i--) {
                    char c = line.charAt(i);
                    if ("。！？!?\n".indexOf(c) >= 0) {
                        cut = i + 1;
                        break;
                    }
                }
                if (cut == -1) {
                    for (int i = end - 1; i >= minCut; i--) {
                        char c = line.charAt(i);
                        if ("，,；;、 ".indexOf(c) >= 0) {
                            cut = i + 1;
                            break;
                        }
                    }
                }
                if (cut == -1) {
                    cut = end;
                }
                String part = line.substring(start, cut).trim();
                if (!part.isEmpty()) {
                    paragraphs.add(part);
                }
                start = cut;
            }
        }

        @Override
        public void onDestroy() {
            paragraphs.clear();
        }

        @Override
        public int getCount() {
            return paragraphs.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_task_content_item);
            String text = (position >= 0 && position < paragraphs.size()) ? paragraphs.get(position) : "";
            row.setTextViewText(R.id.widget_content_item_text, text);

            Intent fillInIntent = new Intent();
            fillInIntent.putExtra("navSource", "widget");
            if (activeConversationId != null) {
                fillInIntent.putExtra("conversationId", activeConversationId);
            }
            if (activeTaskId != null) {
                fillInIntent.putExtra("taskId", activeTaskId);
            }
            String uriStr = "nvidiapatch://widget/"
                    + Uri.encode(activeTaskId != null ? activeTaskId : "none")
                    + "/"
                    + Uri.encode(activeConversationId != null ? activeConversationId : "none")
                    + "?p=" + position;
            fillInIntent.setData(Uri.parse(uriStr));
            row.setOnClickFillInIntent(R.id.widget_content_item_root, fillInIntent);
            return row;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
