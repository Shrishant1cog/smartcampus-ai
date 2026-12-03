import 'package:flutter/material.dart';

import '../api_client.dart';
import '../models.dart';

class NotesScreen extends StatefulWidget {
  final SmartCampusApiClient api;

  const NotesScreen({super.key, required this.api});

  @override
  State<NotesScreen> createState() => _NotesScreenState();
}

class _NotesScreenState extends State<NotesScreen> {
  final TextEditingController _searchController = TextEditingController();
  String _mode = 'all';
  bool _loading = true;
  List<LibraryResource> _resources = <LibraryResource>[];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = _mode == 'relevant'
        ? await widget.api.getRelevantResources()
        : await widget.api.getLibraryResources(
            query: _searchController.text.trim(),
            bookmarked: _mode == 'bookmarked',
          );
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (res.ok) {
        _resources = res.data ?? <LibraryResource>[];
      } else {
        _error = res.errorMessage;
      }
    });
  }

  Future<void> _toggleBookmark(LibraryResource item) async {
    final res = await widget.api.toggleBookmark(item.id, !item.isBookmarked);
    if (res.ok) {
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _searchController,
                  decoration: const InputDecoration(
                    hintText: 'Search notes, subject, module...',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  onSubmitted: (_) => _load(),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(onPressed: _load, child: const Text('Search')),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'all', label: Text('All')),
              ButtonSegment(value: 'relevant', label: Text('Relevant')),
              ButtonSegment(value: 'bookmarked', label: Text('Saved')),
            ],
            selected: <String>{_mode},
            onSelectionChanged: (sel) {
              setState(() => _mode = sel.first);
              _load();
            },
          ),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? Center(child: Text(_error!))
                  : _resources.isEmpty
                      ? const Center(child: Text('No matching notes found.'))
                      : RefreshIndicator(
                          onRefresh: _load,
                          child: ListView.builder(
                            padding: const EdgeInsets.all(16),
                            itemCount: _resources.length,
                            itemBuilder: (context, index) {
                              final item = _resources[index];
                              return Card(
                                child: ListTile(
                                  title: Text(item.generatedName ?? item.originalName),
                                  subtitle: Text(
                                    '${item.subjectName ?? 'General'} · ${item.category ?? 'notes'} · v${item.version}',
                                  ),
                                  trailing: IconButton(
                                    icon: Icon(
                                      item.isBookmarked ? Icons.bookmark : Icons.bookmark_border,
                                    ),
                                    onPressed: () => _toggleBookmark(item),
                                  ),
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
