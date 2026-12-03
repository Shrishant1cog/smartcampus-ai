import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:smartcampus_mobile/main.dart';
import 'package:smartcampus_mobile/src/api_client.dart';
import 'package:smartcampus_mobile/src/token_storage.dart';

void main() {
  testWidgets('renders Sign in with Google when unauthenticated', (WidgetTester tester) async {
    final client = SmartCampusApiClient(
      baseUrl: 'http://127.0.0.1:4000',
      tokenStorage: InMemoryTokenStorage(),
      httpClient: MockClient((_) async => http.Response('{}', 401)),
    );

    await tester.pumpWidget(SmartCampusApp(apiClient: client));
    await tester.pumpAndSettle();

    expect(find.text('SmartCampus AI'), findsWidgets);
    expect(find.text('Sign in with Google'), findsOneWidget);
  });

  testWidgets('renders student dashboard with Current & Next Class and no calendar on homepage',
      (WidgetTester tester) async {
    final mockHttp = MockClient((request) async {
      if (request.url.path == '/auth/me') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'data': {
              'user': {
                'id': 'u1',
                'email': 'student@smartcampus.edu',
                'name': 'Aarav Sharma',
                'role': 'student',
              },
            },
          }),
          200,
        );
      }
      if (request.url.path == '/timetable/now') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'data': {
              'currentClass': {
                'id': 'c1',
                'dayOfWeek': 1,
                'startsAt': '2026-12-10T09:00:00.000Z',
                'endsAt': '2026-12-10T10:00:00.000Z',
                'subject': {
                  'id': 's1',
                  'name': 'Data Structures',
                  'code': 'CS201',
                  'colorSlot': {'hexColor': '#0D9488'},
                },
              },
              'nextClass': null,
            },
          }),
          200,
        );
      }
      if (request.url.path == '/events') {
        return http.Response(
          jsonEncode({
            'ok': true,
            'data': {
              'events': [
                {
                  'id': 'e1',
                  'title': 'Winter Hackathon',
                  'type': 'hackathon',
                  'status': 'published',
                  'isPostponed': false,
                  'startsAt': '2026-12-15T09:00:00.000Z',
                },
              ],
            },
          }),
          200,
        );
      }
      if (request.url.path == '/library/relevant') {
        return http.Response(
          jsonEncode({'ok': true, 'data': {'relevant': <dynamic>[]}}),
          200,
        );
      }
      if (request.url.path == '/notifications') {
        return http.Response(
          jsonEncode({'ok': true, 'data': {'notifications': <dynamic>[], 'unreadCount': 0}}),
          200,
        );
      }
      return http.Response(jsonEncode({'ok': true, 'data': <String, dynamic>{}}), 200);
    });

    final client = SmartCampusApiClient(
      baseUrl: 'http://127.0.0.1:4000',
      tokenStorage: InMemoryTokenStorage('test-bearer-token'),
      httpClient: mockHttp,
    );

    await tester.pumpWidget(SmartCampusApp(apiClient: client));
    await tester.pumpAndSettle();

    expect(find.text('Welcome, Aarav Sharma'), findsOneWidget);
    expect(find.textContaining('Data Structures'), findsOneWidget);
    expect(find.text('Winter Hackathon'), findsOneWidget);
    expect(find.text('Academic Calendar'), findsNothing);
  });
}
