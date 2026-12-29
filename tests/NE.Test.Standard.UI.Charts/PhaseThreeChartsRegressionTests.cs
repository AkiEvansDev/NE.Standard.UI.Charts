using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using NE.Standard.UI.Abstractions.Binding;
using NE.Standard.UI.Abstractions.Interaction;
using NE.Standard.UI.Abstractions.Navigation;
using NE.Standard.UI.Abstractions.Recursive;
using NE.Standard.UI.Application;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Compiled.Models;
using NE.Standard.UI.Components.BuiltIns.Items;
using NE.Standard.UI.Components.BuiltIns.Layouts;
using NE.Standard.UI.Components.BuiltIns.Models;
using NE.Standard.UI.Controllers;
using NE.Standard.UI.Primitives.Annotations;
using NE.Standard.UI.Primitives.Binding;
using NE.Standard.UI.Shell.Commands;
using NE.Standard.UI.Shell.Hosting;
using NE.Standard.UI.Shell.Navigation;
using NE.Standard.UI.Shell.Sessions;
using NE.Standard.UI.Startup;
using NE.Standard.UI.Testing;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>Regression tests for Phase 3 Charts arithmetic clamping, radar 2-spoke edges, gauge rendering, and templated point clicks.</summary>
public sealed partial class PhaseThreeChartsRegressionTests
{
    [Fact]
    public void ChartStackingClampsOverflowAndSkipsNonFiniteReadings()
    {
        ChartPoint[][] series =
        [
            [new("a", 0, 1e308), new("b", 1, double.NaN)],
            [new("a", 0, 1e308), new("b", 1, 4)]
        ];

        List<ChartPoint>[] stacked = ChartStacking.Stack(series);

        Assert.Equal(double.MaxValue, stacked[1][0].Y);
        Assert.Null(stacked[0][1].Y);
        Assert.Equal(4d, stacked[1][1].Y);
        Assert.Equal(0d, stacked[1][1].Base);
    }

    [Fact]
    public void ChartRadarReachIgnoresNonFiniteReadingsAndTwoSpokeEdgesEmitSingleSegment()
    {
        ChartScale scale = new(0, 100);

        Assert.Equal(0d, ChartRadar.Reach(scale, double.NaN, 50));
        Assert.Equal(0d, ChartRadar.Reach(scale, double.PositiveInfinity, 50));

        IReadOnlyList<ChartSegment> edges = ChartRadar.Edges([new(0, -10), new(0, 10)]);
        ChartSegment edge = Assert.Single(edges);

        Assert.Equal(new ChartSegment(0, -10, 0, 10), edge);
    }

    [Fact]
    public async Task GaugeRendersWideRangeBandsWithoutOverflow()
    {
        GaugeComponent gauge = new("gauge");

        _ = Assert.Throws<ArgumentOutOfRangeException>(() => gauge.SetRange(100, 10));
        _ = Assert.Throws<ArgumentOutOfRangeException>(() => gauge.AddBand(50, 10));

        (var html, _) = await ChartsWordsRenderTests.RenderAsync<WideGaugeView>();

        Assert.Contains("--ui-arc-from: 0; --ui-arc-to: 0.5;", html, StringComparison.Ordinal);
        Assert.Contains("--ui-arc-from: 0.5; --ui-arc-to: 1;", html, StringComparison.Ordinal);
    }

    private sealed class WideGaugeView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.wide-gauge";

        protected override IVisualComponent CreateContent()
            => new ContainerComponent()
                .AddChild(new GaugeComponent("wide")
                    .SetRange(-1e308, 1e308)
                    .AddBand(-1e308, 0)
                    .AddBand(0, 1e308)
                    .SetValue(0)
                );
    }

    [Fact]
    public async Task TemplatedBarChartPointClickResolvesOuterRowKeyPointAndSeriesAndRefusesDisabledRow()
    {
        await using UITestApp app = UITestApp.Create<TemplatedChartStartup>();
        IUIHost host = app.Services.GetRequiredService<IUIHost>();
        UIViewResolution resolved = await host.ResolveViewAsync(
            new UINavigationRequest { Route = "/templated-chart" },
            new UserSessionInitData { ConnectionId = Guid.NewGuid().ToString("N"), ClientWindowId = "tab-1" },
            UIViewRequestPhase.Open,
            TestContext.Current.CancellationToken);
        RuntimeResolution runtime = await host.AttachRuntimeAsync(resolved, "tab-1", TestContext.Current.CancellationToken);

        TemplatedChartController controller = Assert.IsType<TemplatedChartController>(runtime.Runtime!.Controller);
        CompiledUIEvent clickEvent = Assert.Single(runtime.CompiledView.Events.All, static ev => ev.Command == nameof(TemplatedChartController.PointClicked));

        UICommandExecutionResult ok = await host.ProcessEventAsync(runtime.Handle, new UICommandRequest { EventId = clickEvent.Id, DynamicParameters = ["dept-eng", "q1", "revenue"] }, TestContext.Current.CancellationToken);
        Assert.True(ok.Command.Success);
        Assert.Equal([("dept-eng", "q1", "revenue")], controller.Clicks);

        UICommandExecutionResult refused = await host.ProcessEventAsync(runtime.Handle, new UICommandRequest { EventId = clickEvent.Id, DynamicParameters = ["dept-locked", "q1", "revenue"] }, TestContext.Current.CancellationToken);
        Assert.True(refused.Refused);
        Assert.False(refused.Command.Success);
        Assert.Equal([("dept-eng", "q1", "revenue")], controller.Clicks);
    }

    private sealed class TemplatedChartStartup : UIStartupBase
    {
        protected override void ConfigureApplication(UIApplicationBuilder application)
            => _ = application.Route<TemplatedChartView, TemplatedChartController>("/templated-chart");
    }

    private sealed class DepartmentItem : TextItem
    {
        public RecursiveCollection<QuarterReading> Readings { get; } = [];
    }

    private sealed partial class QuarterReading(string id, string quarter, double revenue) : RecursiveObservable, IBindableItem
    {
        [RecursiveMember(false)]
        public string Id { get; } = id;

        [RecursiveMember]
        public partial string Quarter { get; set; } = quarter;

        [RecursiveMember]
        public partial double Revenue { get; set; } = revenue;
    }

    private sealed partial class TemplatedChartController : UIControllerBase
    {
        public TemplatedChartController()
        {
            DepartmentItem eng = new() { Id = "dept-eng", Title = "Engineering", Enabled = true };
            eng.Readings.Add(new QuarterReading("q1", "Q1", 120));

            DepartmentItem locked = new() { Id = "dept-locked", Title = "Locked", Enabled = false };
            locked.Readings.Add(new QuarterReading("q1", "Q1", 80));

            Departments.Add(eng);
            Departments.Add(locked);
        }

        [RecursiveMember(false)]
        public RecursiveCollection<DepartmentItem> Departments { get; } = [];

        public List<(string Row, string Point, string Series)> Clicks { get; } = [];

        [UICommand]
        public void PointClicked(string row, string pt, string ser)
            => Clicks.Add((row, pt, ser));
    }

    private sealed class TemplatedChartView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.templated-point-click";

        protected override IVisualComponent CreateContent()
            => new ItemsViewComponent()
                .BindItems<TemplatedChartController>(static x => x.Departments)
                .SetTemplate(new ContainerComponent()
                    .BindEnabled<DepartmentItem>(static x => x.Enabled, scope: UIBindingScope.Relative)
                    .AddChild(new BarChartComponent("dept-chart")
                        .BindItems<DepartmentItem>(static x => x.Readings, scope: UIBindingScope.Relative)
                        .SetX(nameof(QuarterReading.Quarter))
                        .AddSeries("revenue", "Revenue", nameof(QuarterReading.Revenue))
                        .OnPointClick(
                            nameof(TemplatedChartController.PointClicked),
                            UIAction.ArgCurrentItemKey("row"),
                            ChartArguments.Point("pt"),
                            ChartArguments.Series("ser"))
                    )
                );
    }
}
