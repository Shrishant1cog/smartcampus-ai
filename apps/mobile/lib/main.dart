import 'package:flutter/material.dart';

void main() {
  runApp(const SmartCampusApp());
}

/// SmartCampus AI mobile client.
///
/// The mobile app is a thin client over the same backend and database as the
/// web client and the WhatsApp channel (see AGENTS.md). It contains no
/// business logic of its own.
class SmartCampusApp extends StatelessWidget {
  const SmartCampusApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'SmartCampus AI',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF2F5BD8)),
        useMaterial3: true,
      ),
      home: const HomePage(),
    );
  }
}

/// Placeholder shell for Phase 1B — no product features yet.
class HomePage extends StatelessWidget {
  const HomePage({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(title: const Text('SmartCampus AI')),
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                'SmartCampus AI',
                style: theme.textTheme.headlineSmall,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 12),
              Text(
                'Mobile client — Phase 1B foundation. '
                'The mobile app uses the same backend and database as the web '
                'client and the WhatsApp channel.',
                style: theme.textTheme.bodyMedium,
                textAlign: TextAlign.center,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
