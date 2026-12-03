import 'package:flutter/material.dart';

import '../api_client.dart';
import '../models.dart';

class TimetableScreen extends StatefulWidget {
  final SmartCampusApiClient api;

  const TimetableScreen({super.key, required this.api});

  @override
  State<TimetableScreen> createState() => _TimetableScreenState();
}

class _TimetableScreenState extends State<TimetableScreen> {
  static const _dayNames = <int, String>{
    1: 'Monday',
    2: 'Tuesday',
    3: 'Wednesday',
    4: 'Thursday',
    5: 'Friday',
    6: 'Saturday',
    7: 'Sunday',
  };

  bool _loading = true;
  List<TimetableCell> _cells = <TimetableCell>[];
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
    final res = await widget.api.getTimetable();
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (res.ok) {
        _cells = res.data ?? <TimetableCell>[];
      } else {
        _error = res.errorMessage;
      }
    });
  }

  Color _parseColor(String hex) {
    final cleaned = hex.replaceFirst('#', '');
    if (cleaned.length == 6) {
      return Color(int.parse('FF$cleaned', radix: 16));
    }
    return const Color(0xFF0D9488);
  }

  String _hhmm(String iso) => iso.length >= 16 ? iso.substring(11, 16) : iso;

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) return Center(child: Text(_error!));
    if (_cells.isEmpty) return const Center(child: Text('No timetable entries found.'));

    final byDay = <int, List<TimetableCell>>{};
    for (final cell in _cells) {
      byDay.putIfAbsent(cell.dayOfWeek, () => <TimetableCell>[]).add(cell);
    }
    final days = byDay.keys.toList()..sort();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: days.length,
        itemBuilder: (context, index) {
          final day = days[index];
          final items = byDay[day]!;
          return Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _dayNames[day] ?? 'Day $day',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const Divider(),
                  ...items.map(
                    (c) => ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: CircleAvatar(
                        radius: 8,
                        backgroundColor: _parseColor(c.subject.hexColor),
                      ),
                      // Subject name only — never display room numbers (AGENTS.md §8)
                      title: Text(c.subject.name),
                      subtitle: Text('${_hhmm(c.startsAt)} – ${_hhmm(c.endsAt)}'),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
