import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:smartcampus_mobile/main.dart';

void main() {
  testWidgets('renders the app shell', (WidgetTester tester) async {
    await tester.pumpWidget(const SmartCampusApp());

    expect(find.text('SmartCampus AI'), findsWidgets);
    expect(find.byType(MaterialApp), findsOneWidget);
  });
}
