using NE.Standard.UI.Abstractions.Binding.Properties;
using NE.Standard.UI.Primitives.Annotations;

namespace NE.Standard.UI.Charts;

/// <summary>
/// A chart whose series draw a point mark where a series meets an x or a spoke — a line, an area, a radar.
/// </summary>
public interface IMarkerChartComponent
{
    /// <summary>Gets the registered property key for <see cref="ShowMarkers"/>.</summary>
    static UIProperty ShowMarkersProperty { get; } = new(nameof(ShowMarkers));

    /// <summary>Gets or sets whether a mark is drawn at every point; a series may override it.</summary>
    [UIComponentProperty(IsBindable = false, DefaultValue = true)]
    bool? ShowMarkers { get; set; }
}
