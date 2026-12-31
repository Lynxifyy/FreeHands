import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:freehands/app.dart';
import 'package:freehands/app_controller.dart';
import 'package:freehands/theme/palettes.dart';
import 'package:freehands/ui/splash/splash_screen.dart';

void main() {
  testWidgets('shell renders without a backend', (tester) async {
    final controller = FreeHandsController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      FreeHandsApp(controller: controller, showSplash: false),
    );
    await tester.pumpAndSettle();

    expect(find.text('FreeHands'), findsOneWidget);
    expect(find.text('not connected'), findsOneWidget);
    expect(find.text('No agent server connected'), findsOneWidget);
  });

  testWidgets('splash hands over to the shell when it finishes', (
    tester,
  ) async {
    final controller = FreeHandsController();
    addTearDown(controller.dispose);

    var finished = false;
    await tester.pumpWidget(
      MaterialApp(
        home: SplashScreen(
          palette: defaultPalette,
          duration: const Duration(milliseconds: 200),
          onFinished: () => finished = true,
        ),
      ),
    );

    expect(find.text('FREEHANDS'), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 400));
    expect(finished, isTrue);
  });
}
