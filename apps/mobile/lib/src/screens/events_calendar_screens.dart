import 'package:flutter/material.dart';

import '../api_client.dart';
import '../models.dart';

class EventsScreen extends StatefulWidget {
  final SmartCampusApiClient api;

  const EventsScreen({super.key, required this.api});

  @override
  State<EventsScreen> createState() => _EventsScreenState();
}

class _EventsScreenState extends State<EventsScreen> {
  String _selectedType = '';
  bool _loading = true;
  List<EventItem> _events = <EventItem>[];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.getEvents(type: _selectedType.isEmpty ? null : _selectedType);
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (res.ok) {
        _events = res.data ?? <EventItem>[];
      } else {
        _error = res.errorMessage;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: DropdownButtonFormField<String>(
            initialValue: _selectedType,
            decoration: const InputDecoration(
              labelText: 'Filter by event type',
              border: OutlineInputBorder(),
              isDense: true,
            ),
            items: const [
              DropdownMenuItem(value: '', child: Text('All active events')),
              DropdownMenuItem(value: 'hackathon', child: Text('Hackathon')),
              DropdownMenuItem(value: 'workshop', child: Text('Workshop')),
              DropdownMenuItem(value: 'exam', child: Text('Exam')),
              DropdownMenuItem(value: 'assignment', child: Text('Assignment')),
              DropdownMenuItem(value: 'holiday', child: Text('Holiday')),
            ],
            onChanged: (val) {
              setState(() => _selectedType = val ?? '');
              _load();
            },
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? Center(child: Text(_error!))
                  : _events.isEmpty
                      ? const Center(child: Text('No active events found.'))
                      : RefreshIndicator(
                          onRefresh: _load,
                          child: ListView.builder(
                            padding: const EdgeInsets.all(16),
                            itemCount: _events.length,
                            itemBuilder: (context, index) {
                              final ev = _events[index];
                              return Card(
                                child: ListTile(
                                  title: Text(ev.title),
                                  subtitle: Text(
                                    '${ev.type} · ${ev.startsAt.substring(0, 16).replaceFirst('T', ' ')}'
                                    '${ev.location != null ? ' · ${ev.location}' : ''}',
                                  ),
                                  trailing: ev.isPostponed
                                      ? const Chip(label: Text('Postponed'))
                                      : null,
                                ),
                              );
                            },
                          ),
                        ),
        ),
      ],
    );
  }
}

class CalendarScreen extends StatefulWidget {
  final SmartCampusApiClient api;

  const CalendarScreen({super.key, required this.api});

  @override
  State<CalendarScreen> createState() => _CalendarScreenState();
}

class _CalendarScreenState extends State<CalendarScreen> {
  bool _loading = true;
  Map<String, List<EventItem>> _byDate = <String, List<EventItem>>{};
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.getCalendarEvents();
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (res.ok) {
        _byDate = res.data ?? <String, List<EventItem>>{};
      } else {
        _error = res.errorMessage;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final dates = _byDate.keys.toList()..sort();
    return Scaffold(
      appBar: AppBar(title: const Text('Academic Calendar')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : dates.isEmpty
                  ? const Center(child: Text('No scheduled calendar events.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: dates.length,
                        itemBuilder: (context, index) {
                          final day = dates[index];
                          final items = _byDate[day] ?? <EventItem>[];
                          return Card(
                            child: Padding(
                              padding: const EdgeInsets.all(12),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(day, style: Theme.of(context).textTheme.titleMedium),
                                  const Divider(),
                                  ...items.map(
                                    (e) => ListTile(
                                      dense: true,
                                      contentPadding: EdgeInsets.zero,
                                      title: Text(e.title),
                                      subtitle: Text(e.type),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}
