import 'package:flutter/material.dart';

import '../api_client.dart';
import '../models.dart';

class DashboardTab extends StatefulWidget {
  final SmartCampusApiClient api;
  final UserProfile user;
  final VoidCallback onOpenNotes;
  final VoidCallback onOpenEvents;
  final VoidCallback onOpenTimetable;
  final VoidCallback onOpenNotifications;

  const DashboardTab({
    super.key,
    required this.api,
    required this.user,
    required this.onOpenNotes,
    required this.onOpenEvents,
    required this.onOpenTimetable,
    required this.onOpenNotifications,
  });

  @override
  State<DashboardTab> createState() => _DashboardTabState();
}

class _DashboardTabState extends State<DashboardTab> {
  bool _loading = true;
  CurrentNextClasses? _nowClasses;
  List<EventItem> _events = <EventItem>[];
  List<LibraryResource> _notes = <LibraryResource>[];
  List<NotificationItem> _notifications = <NotificationItem>[];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final results = await Future.wait<dynamic>(<Future<dynamic>>[
      widget.api.getCurrentAndNextClass(),
      widget.api.getEvents(limit: 4),
      widget.api.getRelevantResources(),
      widget.api.getNotifications(),
    ]);

    if (!mounted) return;
    final tt = results[0] as ApiResponse<CurrentNextClasses>;
    final ev = results[1] as ApiResponse<List<EventItem>>;
    final notes = results[2] as ApiResponse<List<LibraryResource>>;
    final notif = results[3] as ApiResponse<({List<NotificationItem> items, int unreadCount})>;

    setState(() {
      _nowClasses = tt.ok ? tt.data : null;
      _events = ev.ok ? (ev.data ?? <EventItem>[]) : <EventItem>[];
      _notes = notes.ok ? (notes.data ?? <LibraryResource>[]).take(4).toList() : <LibraryResource>[];
      _notifications = notif.ok && notif.data != null
          ? notif.data!.items.take(4).toList()
          : <NotificationItem>[];
      _loading = false;
    });
  }

  String _hhmm(String iso) => iso.length >= 16 ? iso.substring(11, 16) : iso;

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: ListTile(
              title: Text('Welcome, ${widget.user.name}'),
              subtitle: Text('${widget.user.email} · ${widget.user.role.toUpperCase()}'),
            ),
          ),
          const SizedBox(height: 12),
          _SectionCard(
            title: 'Current & Next Class',
            actionLabel: 'Timetable',
            onAction: widget.onOpenTimetable,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _nowClasses?.currentClass != null
                      ? 'Now: ${_nowClasses!.currentClass!.subject.name} (${_hhmm(_nowClasses!.currentClass!.startsAt)} - ${_hhmm(_nowClasses!.currentClass!.endsAt)})'
                      : 'Now: No active class',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                Text(
                  _nowClasses?.nextClass != null
                      ? 'Next: ${_nowClasses!.nextClass!.subject.name} (${_hhmm(_nowClasses!.nextClass!.startsAt)} - ${_hhmm(_nowClasses!.nextClass!.endsAt)})'
                      : 'Next: No upcoming class today',
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          _SectionCard(
            title: 'Upcoming Events',
            actionLabel: 'All events',
            onAction: widget.onOpenEvents,
            child: _events.isEmpty
                ? const Text('No active upcoming events.')
                : Column(
                    children: _events
                        .map(
                          (e) => ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(e.title),
                            subtitle: Text('${e.type} · ${e.startsAt.substring(0, 16).replaceFirst('T', ' ')}'),
                          ),
                        )
                        .toList(),
                  ),
          ),
          const SizedBox(height: 12),
          _SectionCard(
            title: 'Relevant Notes',
            actionLabel: 'Library',
            onAction: widget.onOpenNotes,
            child: _notes.isEmpty
                ? const Text('No accepted notes yet.')
                : Column(
                    children: _notes
                        .map(
                          (n) => ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(n.generatedName ?? n.originalName),
                            subtitle: Text('${n.subjectName ?? 'General'} · ${n.category ?? 'notes'}'),
                          ),
                        )
                        .toList(),
                  ),
          ),
          const SizedBox(height: 12),
          _SectionCard(
            title: 'Recent Notifications',
            actionLabel: 'Inbox',
            onAction: widget.onOpenNotifications,
            child: _notifications.isEmpty
                ? const Text('All caught up.')
                : Column(
                    children: _notifications
                        .map(
                          (n) => ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(n.title),
                            subtitle: Text(n.body),
                          ),
                        )
                        .toList(),
                  ),
          ),
        ],
      ),
    );
  }
}

class _SectionCard extends StatelessWidget {
  final String title;
  final String actionLabel;
  final VoidCallback onAction;
  final Widget child;

  const _SectionCard({
    required this.title,
    required this.actionLabel,
    required this.onAction,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(title, style: Theme.of(context).textTheme.titleMedium),
                TextButton(onPressed: onAction, child: Text(actionLabel)),
              ],
            ),
            const SizedBox(height: 6),
            child,
          ],
        ),
      ),
    );
  }
}
